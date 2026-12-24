"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import {
  api,
  CooperativeManagement as CooperativeManagementData,
  MyCooperativeInvitation,
  CooperativeSummary,
} from "@/lib/api";

interface Props {
  token: string | null;
  isAuthenticated: boolean;
}

export function CooperativeMemberManagement({ token, isAuthenticated }: Props) {
  const [cooperatives, setCooperatives] = useState<CooperativeSummary[]>([]);
  const [myInvitations, setMyInvitations] = useState<MyCooperativeInvitation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [management, setManagement] = useState<CooperativeManagementData | null>(null);
  const [walletAddress, setWalletAddress] = useState("");
  const [role, setRole] = useState<"MEMBER" | "ADMIN">("MEMBER");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadManagement = useCallback(async (cooperativeId: string) => {
    if (!token || !cooperativeId) return;
    setLoading(true);
    setError(null);
    try {
      setManagement(await api.cooperatives.getManagement(token, cooperativeId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load cooperative members.");
      setManagement(null);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      setCooperatives([]);
      setMyInvitations([]);
      setSelectedId("");
      setManagement(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([
      api.cooperatives.listManaged(token),
      api.cooperatives.listMyInvitations(token),
    ])
      .then(([{ items }, { items: invitations }]) => {
        if (!active) return;
        setCooperatives(items);
        setMyInvitations(invitations);
        setSelectedId((current) => items.some((item) => item.id === current) ? current : (items[0]?.id ?? ""));
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Unable to load your cooperatives.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [isAuthenticated, token]);

  const handleAcceptInvitation = async (invitation: MyCooperativeInvitation) => {
    if (!token || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.cooperatives.acceptInvitation(token, invitation.cooperativeId, invitation.id);
      setMyInvitations((current) => current.filter((item) => item.id !== invitation.id));
      setNotice(`Invitation accepted. You joined ${invitation.cooperative.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to accept cooperative invitation.");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (selectedId) void loadManagement(selectedId);
    else setManagement(null);
  }, [selectedId, loadManagement]);

  const handleInvite = async (event: FormEvent) => {
    event.preventDefault();
    if (!token || !selectedId) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.cooperatives.inviteMember(token, selectedId, { walletAddress, role });
      setWalletAddress("");
      setNotice("Invitation created and marked pending.");
      await loadManagement(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create invitation.");
    } finally {
      setSaving(false);
    }
  };

  const handleRoleChange = async (memberWallet: string, nextRole: "MEMBER" | "ADMIN") => {
    if (!token || !selectedId) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.cooperatives.updateMemberRole(token, selectedId, memberWallet, nextRole);
      setNotice("Member role updated.");
      await loadManagement(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update member role.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-10 rounded-xl border border-slate-200 bg-white p-6 shadow-sm" aria-labelledby="member-management-title">
      <h2 id="member-management-title" className="text-xl font-semibold text-slate-900">
        Manage cooperative members
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Invite members by Stellar wallet address and manage member or admin access.
      </p>

      {!isAuthenticated || !token ? (
        <p className="mt-5 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
          Connect and authenticate your Stellar wallet to manage cooperatives.
        </p>
      ) : (
        <>
          {error && <div role="alert" className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
          {notice && <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

          {myInvitations.length > 0 && (
            <div className="mt-5">
              <h3 className="text-base font-semibold text-slate-900">
                Invitations for this wallet ({myInvitations.length})
              </h3>
              <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
                {myInvitations.map((invitation) => (
                  <li key={invitation.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-sm text-slate-700">
                      {invitation.cooperative.name} · {invitation.role === "ADMIN" ? "Admin" : "Member"}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleAcceptInvitation(invitation)}
                      className="rounded-lg border border-emerald-700 px-3 py-1.5 text-sm font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      Accept invitation
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {cooperatives.length > 0 && (
            <div className="mt-5">
              <label htmlFor="managed-cooperative" className="mb-1 block text-sm font-medium text-slate-700">
                Cooperative
              </label>
              <select
                id="managed-cooperative"
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                {cooperatives.map((cooperative) => (
                  <option key={cooperative.id} value={cooperative.id}>
                    {cooperative.name} — {cooperative.region}
                  </option>
                ))}
              </select>
            </div>
          )}

          {loading && <p className="mt-4 text-sm text-slate-600" role="status">Loading cooperative members…</p>}
          {!loading && cooperatives.length === 0 && !error && (
            <p className="mt-4 text-sm text-slate-600">No cooperatives are available to manage with this wallet.</p>
          )}

          {management && !loading && (
            <>
              <div className="mt-6">
                <h3 className="text-base font-semibold text-slate-900">Members ({management.members.length})</h3>
                {management.members.length ? (
                  <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
                    {management.members.map((member) => (
                      <li key={member.walletAddress} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="break-all font-mono text-xs text-slate-700">{member.walletAddress}</span>
                        <label className="flex items-center gap-2 text-sm text-slate-700">
                          Role
                          <select
                            aria-label={`Role for ${member.walletAddress}`}
                            value={member.role}
                            disabled={saving}
                            onChange={(event) => void handleRoleChange(member.walletAddress, event.target.value as "MEMBER" | "ADMIN")}
                            className="rounded border border-slate-300 px-2 py-1"
                          >
                            <option value="MEMBER">Member</option>
                            <option value="ADMIN">Admin</option>
                          </select>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm text-slate-600">No members found.</p>}
              </div>

              <div className="mt-6">
                <h3 className="text-base font-semibold text-slate-900">Pending invitations ({management.invitations.length})</h3>
                {management.invitations.length ? (
                  <ul className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200">
                    {management.invitations.map((invitation) => (
                      <li key={invitation.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:justify-between">
                        <span className="break-all font-mono text-xs">{invitation.walletAddress}</span>
                        <span>{invitation.role === "ADMIN" ? "Admin" : "Member"} · Pending</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="mt-2 text-sm text-slate-600">No pending invitations.</p>}
              </div>

              <form onSubmit={handleInvite} className="mt-6 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <div>
                  <label htmlFor="invite-wallet" className="mb-1 block text-sm font-medium text-slate-700">
                    Invite Stellar wallet address
                  </label>
                  <input
                    id="invite-wallet"
                    required
                    pattern="G[A-Za-z2-7]{55}"
                    maxLength={56}
                    value={walletAddress}
                    onChange={(event) => setWalletAddress(event.target.value)}
                    placeholder="G…"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="invite-role" className="mb-1 block text-sm font-medium text-slate-700">Role</label>
                  <select
                    id="invite-role"
                    value={role}
                    onChange={(event) => setRole(event.target.value as "MEMBER" | "ADMIN")}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="MEMBER">Member</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={saving || !selectedId}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? "Saving…" : "Invite"}
                </button>
              </form>
            </>
          )}
        </>
      )}
    </section>
  );
}
