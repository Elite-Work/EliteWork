"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { signTransaction } from "@stellar/freighter-api";
import { useAuth } from "@/hooks/useAuth";
import { useTradeDetail } from "@/hooks/useTradeDetail";
import { useToast } from "@/hooks/useToast";
import { useWallet } from "@/hooks/useWallet";
import { api, ApiError } from "@/lib/api";
import { apiConfig } from "@/lib/api";
import { CopyButton } from "@/components/ui/CopyButton";
import { DEFAULT_TIMEZONE } from "@/lib/tradeDeadline";

function formatDate(dateString: string, timezone: string = DEFAULT_TIMEZONE) {
  return new Date(dateString).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  });
}

function formatAddress(address: string) {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function InfoCard({
  title,
  value,
  helper,
}: {
  title: string;
  value: string;
  helper: string;
}) {
  return (
    <div className="rounded-lg border border-border-default bg-bg-card p-4">
      <p className="text-xs uppercase tracking-wide text-text-secondary">{title}</p>
      <p className="mt-3 text-lg font-semibold text-text-primary font-mono">{value}</p>
      <p className="mt-2 text-xs text-text-secondary">{helper}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const colors: Record<string, string> = {
    // Light-theme text uses the -700/-800 shades; the -400 shades fail AA on white.
    FUNDED: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30",
    PENDING: "bg-amber-500/15 text-amber-800 dark:text-amber-400 border-amber-500/30",
    SETTLED: "bg-blue-500/15 text-blue-700 dark:text-blue-400 border-blue-500/30",
    DISPUTED: "bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30",
    CANCELLED: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30",
  };
  const cls = colors[status.toUpperCase()] ?? "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 border-zinc-500/30";
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {status}
    </span>
  );
}

type UserRole = "buyer" | "seller" | "mediator" | "observer";

function deriveRole(
  walletAddress: string | null,
  buyerAddress: string,
  sellerAddress: string,
): UserRole {
  if (!walletAddress) return "observer";
  const addr = walletAddress.toLowerCase();
  if (addr === buyerAddress.toLowerCase()) return "buyer";
  if (addr === sellerAddress.toLowerCase()) return "seller";
  return "observer";
}

export default function TradeDetailPage() {
  const params = useParams<{ id: string }>();
  const tradeId = params?.id ?? "UNKNOWN";

  const { token, address, isAuthenticated } = useAuth();
  const { trade, loading, error, refetch } = useTradeDetail(tradeId);
  const { balance, asset } = useWallet();
  const { addToast } = useToast();

  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);

  const role: UserRole = trade
    ? deriveRole(address, trade.buyerAddress, trade.sellerAddress)
    : "observer";

  const status = (trade?.status ?? "").toUpperCase();

  async function runAction(
    label: string,
    apiCall: () => Promise<{ unsignedXdr: string }>,
  ) {
    if (!token) return;

    setActionLoading(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const { unsignedXdr } = await apiCall();
      const networkPassphrase = apiConfig.getStellarNetworkPassphrase();

      const result = await signTransaction(unsignedXdr, {
        networkPassphrase,
        address: address ?? undefined,
      });

      if ("error" in result && result.error) {
        throw new Error((result.error as { message?: string }).message ?? "Signing failed");
      }

      setActionSuccess(`${label} signed successfully. Submit the transaction to Stellar to finalize.`);
      void refetch();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : `${label} failed`;
      setActionError(message);
    } finally {
      setActionLoading(false);
    }
  }

  function handleDeposit() {
    void runAction("Deposit", () => api.trades.deposit(token!, tradeId));
  }

  function handleConfirmDelivery() {
    void runAction("Confirm Delivery", () => api.trades.confirmDelivery(token!, tradeId));
  }

  function handleReleaseFunds() {
    void runAction("Release Funds", () => api.trades.releaseFunds(token!, tradeId));
  }

  // #500: receipts only make sense once a trade has reached a terminal,
  // documentable state.
  const canDownloadReceipt =
    (status === "COMPLETED" || status === "DISPUTED") && role !== "observer";

  async function handleDownloadReceipt() {
    if (!token) return;

    setReceiptLoading(true);
    setReceiptError(null);

    try {
      const blob = await api.trades.downloadReceipt(token, tradeId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `trade-${tradeId}-receipt.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setReceiptError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Failed to download receipt",
      );
    } finally {
      setReceiptLoading(false);
    }
  }

  function handleInitiateDispute() {
    const reason = window.prompt("Enter dispute reason (min 10 characters):");
    if (!reason || reason.length < 10) {
      setActionError("Dispute reason must be at least 10 characters.");
      return;
    }
    void runAction("Initiate Dispute", () =>
      api.trades.initiateDispute(token!, tradeId, reason, "other"),
    );
  }

  return (
    <div className="px-6 py-8 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-semibold text-text-primary">Trade Details</h1>
        <Link
          href="/trades"
          className="px-3 py-1.5 rounded-md border border-border-default hover:border-border-hover text-text-secondary hover:text-text-primary transition-colors"
        >
          Back to Trades
        </Link>
      </div>

      {/* Loading state */}
      {loading && (
        <div role="status" className="flex items-center justify-center py-12">
          <svg aria-hidden="true" className="animate-spin w-8 h-8 text-gold" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" strokeOpacity="0.25" />
            <path d="M12 2a10 10 0 0 1 10 10" />
          </svg>
          <span className="sr-only">Loading trade…</span>
        </div>
      )}

      {error && !loading && (
        <div role="alert" className="rounded-lg border border-status-danger/20 bg-red-500/10 px-4 py-3 text-center">
          <p className="text-red-700 dark:text-red-400 text-sm">{error}</p>
          <button
            onClick={() => void refetch()}
            className="mt-2 text-xs underline text-text-secondary hover:text-text-primary"
          >
            Retry
          </button>
        </div>
      )}

      {/* Trade data */}
      {!loading && !error && trade && (
        <div className="space-y-6">
          {/* Identity row */}
          <div className="rounded-lg border border-border-default bg-bg-card p-5">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-text-secondary">Trade ID</p>
                <div className="mt-2 flex items-center gap-2">
                  <p className="text-xl font-semibold text-text-primary font-mono break-all">
                    {trade.tradeId}
                  </p>
                  <CopyButton
                    value={trade.tradeId}
                    label="Trade ID"
                    onCopied={() => addToast({ type: "success", message: "Copied", duration: 2000 })}
                  />
                </div>
                <p className="mt-2 text-xs text-text-secondary">Created: {formatDate(trade.createdAt)}</p>
                <p className="mt-1 text-xs text-text-secondary">Updated: {formatDate(trade.updatedAt)}</p>
              </div>
              <div className="flex flex-col items-start sm:items-end gap-2">
                <StatusBadge status={trade.status} />
                {role !== "observer" && (
                  <span className="text-xs text-text-secondary capitalize">Your role: {role}</span>
                )}
              </div>
            </div>
          </div>

          {/* Wallet balance */}
          {isAuthenticated && balance !== null && (
            <div className="rounded-lg border border-border-default bg-bg-card p-4 flex items-center justify-between">
              <p className="text-xs uppercase tracking-wide text-text-secondary">Wallet Balance</p>
              <p className="text-sm font-semibold text-text-primary">
                {balance} {asset}
              </p>
            </div>
          )}

          {/* On-chain + off-chain status panel */}
          <div className="rounded-lg border border-border-default bg-bg-card p-5 space-y-3">
            <p className="text-xs uppercase tracking-wide text-text-secondary mb-3">Contract State</p>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-text-secondary">Off-chain (Prisma):</span>{" "}
                <span className="font-medium text-text-primary capitalize">{trade.status.toLowerCase()}</span>
              </div>
              <div>
                <span className="text-text-secondary">On-chain (Soroban):</span>{" "}
                <span className="font-medium text-text-primary capitalize">{trade.status.toLowerCase()}</span>
              </div>
            </div>
          </div>

          {/* Financial summary */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <InfoCard title="Amount" value={`${trade.amountCngn} cNGN`} helper="Total trade value" />
            <InfoCard title="Buyer" value={formatAddress(trade.buyerAddress)} helper="Buyer wallet address" />
            <InfoCard title="Seller" value={formatAddress(trade.sellerAddress)} helper="Seller wallet address" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <InfoCard
              title="Buyer Loss Ratio"
              value={`${(trade.buyerLossBps / 100).toFixed(2)}%`}
              helper="Buyer's share of loss"
            />
            <InfoCard
              title="Seller Loss Ratio"
              value={`${(trade.sellerLossBps / 100).toFixed(2)}%`}
              helper="Seller's share of loss"
            />
          </div>

          {/* Action feedback */}
          {actionError && (
            <div role="alert" className="rounded-lg border border-status-danger/20 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-400">
              {actionError}
            </div>
          )}
          {actionSuccess && (
            <div role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
              {actionSuccess}
            </div>
          )}
          {receiptError && (
            <div className="rounded-lg border border-status-danger/20 bg-red-500/10 px-4 py-3 text-sm text-status-danger">
              {receiptError}
            </div>
          )}

          {/* Role-based action buttons */}
          {isAuthenticated && (
            <div className="rounded-lg border border-border-default bg-bg-card p-5">
              <p className="text-xs uppercase tracking-wide text-text-secondary mb-4">Actions</p>
              <div className="flex flex-wrap gap-3">
                {canDownloadReceipt && (
                  <button
                    onClick={() => void handleDownloadReceipt()}
                    disabled={receiptLoading}
                    data-testid="action-download-receipt"
                    className="rounded-lg border border-border-default px-4 py-2 text-sm font-semibold text-text-primary transition-colors hover:border-border-hover disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {receiptLoading ? "Preparing receipt…" : "Download Receipt"}
                  </button>
                )}

                {role === "buyer" && status === "PENDING" && (
                  <button
                    onClick={handleDeposit}
                    disabled={actionLoading}
                    data-testid="action-deposit"
                    className="rounded-lg bg-gold-hover px-4 py-2 text-sm font-semibold text-text-inverse transition-colors hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading ? "Processing…" : "Deposit Funds"}
                  </button>
                )}

                {role === "buyer" && status === "FUNDED" && (
                  <button
                    onClick={handleConfirmDelivery}
                    disabled={actionLoading}
                    data-testid="action-confirm-delivery"
                    className="rounded-lg bg-gold-hover px-4 py-2 text-sm font-semibold text-text-inverse transition-colors hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading ? "Processing…" : "Confirm Delivery"}
                  </button>
                )}

                {role === "seller" && (status === "FUNDED" || status === "CONFIRMED") && (
                  <button
                    onClick={handleReleaseFunds}
                    disabled={actionLoading}
                    data-testid="action-release-funds"
                    className="rounded-lg bg-gold-hover px-4 py-2 text-sm font-semibold text-text-inverse transition-colors hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading ? "Processing…" : "Release Funds"}
                  </button>
                )}

                {(role === "buyer" || role === "seller") && status === "FUNDED" && (
                  <button
                    onClick={handleInitiateDispute}
                    disabled={actionLoading}
                    data-testid="action-dispute"
                    className="rounded-lg border border-red-500/50 px-4 py-2 text-sm font-semibold text-red-700 dark:text-red-400 transition-colors hover:bg-red-500/10 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Initiate Dispute
                  </button>
                )}

                {role === "mediator" && status === "DISPUTED" && (
                  <p className="text-sm text-text-secondary">
                    Mediation controls are available in the{" "}
                    <Link href="/mediator/disputes" className="underline text-gold-hover">
                      Mediator Panel
                    </Link>
                    .
                  </p>
                )}

                {role === "observer" && (
                  <p className="text-sm text-text-secondary">No actions available — you are not a party to this trade.</p>
                )}

                {(status === "SETTLED" || status === "CANCELLED") && (
                  <p className="text-sm text-text-secondary">This trade is {status.toLowerCase()} and no further actions are available.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Not found */}
      {!loading && !error && !trade && (
        <div className="rounded-lg border border-border-default bg-bg-card dark:bg-surface-1 p-8 text-center">
          <p className="text-text-secondary">Trade not found</p>
        </div>
      )}
    </div>
  );
}
