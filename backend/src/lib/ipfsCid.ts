/**
 * Strict validation for externally supplied IPFS content identifiers.
 *
 * A CID is appended to an IPFS gateway URL and used as a lookup key, so it
 * must be validated before authorization queries or outbound requests. Only
 * canonical CIDv0 (base58btc) and CIDv1 (multibase) encodings are accepted;
 * path separators, query/fragment delimiters, userinfo, percent-escapes,
 * whitespace and control characters are rejected by construction.
 */

const CID_PATTERNS: RegExp[] = [
  /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/, // CIDv0 base58btc (46 chars)
  /^b[a-z2-7]{8,128}$/, // CIDv1 base32 lowercase
  /^B[A-Z2-7]{8,128}$/, // CIDv1 base32 uppercase
  /^z[1-9A-HJ-NP-Za-km-z]{8,128}$/, // CIDv1 base58btc
  /^k[a-z0-9]{8,128}$/, // CIDv1 base36
  /^f[0-9a-f]{8,128}$/, // CIDv1 base16
];

const MAX_CID_LENGTH = 128;

export function isValidIpfsCid(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length === 0 || value.length > MAX_CID_LENGTH) return false;
  if (value.trim() !== value) return false;
  return CID_PATTERNS.some((pattern) => pattern.test(value));
}
