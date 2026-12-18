# Runbook: Rotate Evidence-Storage Credentials

Replace the Pinata credentials used for evidence uploads without interrupting
them. Pinata accepts several keys at once, so the method is: add the new key,
move every pod to it, prove it works, and only then revoke the old one.

Owning docs: [evidence API](../api/evidence.md), [backend guide](../backend.md),
[secrets policy](../secrets-policy.md) and [graceful shutdown](../graceful-shutdown.md).

## What is being rotated

| Credential | Used for | Effect on uploads |
|---|---|---|
| `PINATA_API_KEY` and `PINATA_SECRET` | Every backend upload (video evidence and manifests) | **Rotate as a pair** |
| `PINATA_JWT` | Passed to the backend and frontend pods, but no server code reads it today | None, but it must be replaced when its key is revoked |
| `NEXT_PUBLIC_PINATA_JWT` | Direct browser upload in `VideoUploadCard`, which no page renders today | See [browser token](#browser-token) |
| `IPFS_URL_SIGNING_SECRET` | Signs evidence download links | None. See [download-link secret](#download-link-signing-secret) |

Revoking a key does not unpin files. Existing CIDs stay available as long as the
new key belongs to the **same Pinata account**.

## Prerequisites

- Access to the Pinata account, with permission to create and revoke API keys.
- `kubectl` access to read pods and patch `amana-secrets` in the target
  namespace (`default` in [`infra/k8s`](../../infra/k8s)).
- `curl` and `jq`.
- The current credentials saved in your secrets manager, for rollback.
- A healthy deployment before you start: all backend pods ready and the `ipfs`
  check `up`.
- A rehearsal on staging, and a quiet period for production.

If the credential has leaked, read [Emergency rotation](#emergency-rotation)
first.

## Procedure

### 1. Record the starting state

```bash
kubectl get pods -n default -l app=backend
kubectl port-forward -n default deployment/backend 4000:4000
```

In another terminal:

```bash
curl -s http://localhost:4000/health/detail | jq '.checks.ipfs'
```

Expect `"status": "up"`. If it is `down`, fix that first, otherwise you cannot
tell whether the rotation worked.

### 2. Create the new key

In the Pinata dashboard, in the same account, create a key with the permissions
of the current one. It must allow `pinFileToIPFS` and authentication tests. Give
it a dated name, such as `backend-production-2026-12`. Save the API key, secret
and JWT straight to your secrets manager.

**Do not revoke the old key yet.**

### 3. Test the new key before deploying it

Read the values without putting them in shell history:

```bash
read -r -s NEW_PINATA_API_KEY
read -r -s NEW_PINATA_SECRET
```

Check authentication, then a real upload. The second command matters because a
key can authenticate and still lack upload permission:

```bash
curl -sf https://api.pinata.cloud/data/testAuthentication \
  -H "pinata_api_key: $NEW_PINATA_API_KEY" \
  -H "pinata_secret_api_key: $NEW_PINATA_SECRET"

echo "rotation check" > /tmp/pinata-rotation-check.txt
curl -sf https://api.pinata.cloud/pinning/pinFileToIPFS \
  -H "pinata_api_key: $NEW_PINATA_API_KEY" \
  -H "pinata_secret_api_key: $NEW_PINATA_SECRET" \
  -F file=@/tmp/pinata-rotation-check.txt | jq -r '.IpfsHash'
```

Expect a success message and a CID. If either fails, stop: nothing has changed in
the cluster. Confirm the test file appears in the dashboard next to existing
evidence, which proves it is the right account, then unpin it there.

### 4. Update the secret

If a secrets operator manages `amana-secrets`, update the value in the upstream
store instead and wait for it to sync, because a manual patch will be
overwritten. Otherwise patch only the Pinata keys:

```bash
read -r -s NEW_PINATA_JWT
PATCH_FILE=$(mktemp)
export NEW_PINATA_API_KEY NEW_PINATA_SECRET NEW_PINATA_JWT
jq -n '{stringData: {
  PINATA_API_KEY: env.NEW_PINATA_API_KEY,
  PINATA_SECRET: env.NEW_PINATA_SECRET,
  PINATA_JWT: env.NEW_PINATA_JWT
}}' > "$PATCH_FILE"

kubectl patch secret amana-secrets -n default --type merge --patch-file "$PATCH_FILE"
rm -f "$PATCH_FILE"
```

Do not run `kubectl apply -f infra/k8s/secrets.yaml`: it holds placeholders and
would overwrite every credential. Do not re-create the secret from these keys
alone either, as that can drop the others.

Running pods keep the old values until they restart, so uploads continue.

### 5. Roll the pods

```bash
kubectl rollout restart deployment/backend -n default
kubectl rollout status deployment/backend -n default --timeout=10m
```

The [deployment](../../infra/k8s/backend-deployment.yaml) uses
`maxUnavailable: 0`, and old pods drain in-flight requests before they exit. Both
keys are valid, so old and new pods can upload side by side. The drain is bounded
(20 seconds by default), so a very slow upload can still be cut off; the client
should retry it with the same `Idempotency-Key`.

The frontend pods also receive `PINATA_JWT`. Restart them so that no pod keeps
the old value. That deployment sets no explicit rollout strategy, so watch it
finish:

```bash
kubectl rollout restart deployment/frontend -n default
kubectl rollout status deployment/frontend -n default --timeout=10m
```

### 6. Verify every backend pod

A successful rollout is **not** proof that the key works, because the readiness
probe does not check Pinata
([health probe semantics](../../backend/docs/health-probe-semantics.md)). Check
each pod by name:

```bash
kubectl get pods -n default -l app=backend
kubectl port-forward -n default pod/<pod-name> 4000:4000
curl -s http://localhost:4000/health/detail | jq '.checks.ipfs'
```

Then upload a small test video as a trade party, on a trade kept for testing:

```bash
curl -s -X POST https://<backend-host>/api/v1/evidence/video \
  -H "Authorization: Bearer $TOKEN" \
  -F tradeId=<test-trade-id> \
  -F "file=@sample.mp4;type=video/mp4"
```

Expect `201` with a `cid`. Confirm the upload in the Pinata dashboard, and that
an older evidence file still plays in the app.

### 7. Watch, then revoke the old key

Watch for at least 30 minutes of normal upload traffic:

- logs show `[IPFSService] File uploaded successfully` and no
  `Pinata upload failed`;
- `retry_outcomes_total{operation="ipfs.upload"}` shows no rise in
  `non_retryable` or `exhausted`;
- the old key shows no new use, if your Pinata plan reports it.

Before revoking, make sure no other consumer holds the old key: staging, local
`.env` files, CI and scripts. Then revoke it in the dashboard and repeat the
check in step 6.

### 8. Record the rotation

Log the date, environment, operator and key **name** (never its value). The
Pinata credentials are not in the automated reminder described in the
[secrets policy](../secrets-policy.md#8-secrets-inventory--automated-rotation-schedule),
so add a calendar reminder for the next one. Clear the shell:

```bash
unset NEW_PINATA_API_KEY NEW_PINATA_SECRET NEW_PINATA_JWT TOKEN
rm -f /tmp/pinata-rotation-check.txt
```

## Failure and recovery

| Symptom | Likely cause | Action |
|---|---|---|
| New key fails in step 3 | Copy error or missing permission | Fix or recreate the key. Nothing is deployed yet |
| New pods never become ready | Failure unrelated to Pinata, or a missing secret key | Old pods keep serving. Inspect with `kubectl describe pod` and `kubectl logs` |
| `ipfs` is `down` on some pods | Those pods still have old values, or the sync was late | Check the secret, then restart the deployment again |
| Uploads return `503` | Pinata rejected the key, or the upload circuit is open | Roll back. The circuit allows trial calls after its 30-second cooldown |
| `ipfs` is `up` but uploads fail | The key can authenticate but not pin | Roll back, then create a key with `pinFileToIPFS` |
| Old evidence no longer loads | Gateway problem or wrong account. Revoking a key does not cause this | Check the gateway and confirm the account |

### Roll back

While the old key is still active:

1. Put the old values back using step 4.
2. Restart the deployments as in step 5.
3. Verify every pod as in step 6.

`kubectl rollout undo` alone does **not** roll this back. It restores the pod
template, but new pods still read the current values in `amana-secrets`.

If the old key is already revoked, it cannot be restored. Create another key and
run the procedure again from step 2.

Failed uploads are not queued on the server. Once uploads work, ask affected
users to upload again.

### Emergency rotation

If a key has leaked, the [secrets policy](../secrets-policy.md#3-when-a-secret-is-detected)
says to revoke it **first**. Uploads will fail until the new key is live; that is
the accepted cost.

1. Revoke the leaked key and announce that uploads are unavailable.
2. Run steps 2 to 6 without the overlap.
3. Review recent pins in the account for files you did not create.
4. Open an incident as described in [incident response](./incident-response.md).

## Other environments

- **Local development:** update `PINATA_API_KEY` and `PINATA_SECRET` in
  `backend/.env` and restart `pnpm dev`. The client is created once per process,
  so a running backend never picks up new values.
- **Non-Kubernetes hosts:** update the environment of one instance at a time,
  restart it, and verify it before moving to the next.

## Browser token

Any `NEXT_PUBLIC_` value is compiled into public JavaScript. If
`NEXT_PUBLIC_PINATA_JWT` was ever set for a deployed build, treat that token as
exposed: revoke it, and leave the variable unset. Changing it needs a frontend
rebuild, not only a restart. Uploads should go through `POST /evidence/video`.

## Download-link signing secret

`IPFS_URL_SIGNING_SECRET` must match the secret on a signature-aware gateway; a
public gateway ignores it. The backend signs with one value at a time, so
overlap on the gateway side:

1. Generate a value of at least 32 characters: `openssl rand -hex 32`.
2. Configure the gateway to accept both the old and new secrets.
3. Update `IPFS_URL_SIGNING_SECRET` and roll the backend as above.
4. Wait for old links to expire (`IPFS_URL_TTL_SECONDS`, 300 by default and 3600
   at most), then remove the old secret from the gateway.

If the gateway holds only one secret, links signed with the other value fail
during the switch. Reloading the evidence list issues new ones.

When the variable is unset, links are signed with `JWT_SECRET`, so rotating the
JWT secret changes them too. Set a separate value to avoid that.
