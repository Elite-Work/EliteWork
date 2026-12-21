import { Prisma, PrismaClient, PayoutKind, SettlementRejection } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { recordSettlementRejection } from "../lib/metrics";
import { appLogger } from "../middleware/logger";

/**
 * Why a settlement attempt was refused.
 *
 * Codes are stored and used as metric labels: add new ones freely, but do not
 * rename existing ones. `retryable` means trying again later can work without
 * the trade or schedule changing first.
 */
export const SETTLEMENT_REJECTION_REASONS = {
  INVALID_TRADE_STATUS: { retryable: false },
  CALLER_NOT_AUTHORIZED: { retryable: false },
  RELEASE_SCHEDULE_NOT_FOUND: { retryable: false },
  RELEASE_SCHEDULE_COMPLETED: { retryable: false },
  MILESTONE_OUT_OF_RANGE: { retryable: false },
  MILESTONE_ALREADY_RELEASED: { retryable: false },
  MILESTONE_NOT_DUE: { retryable: true },
  /** An earlier attempt holds the idempotency key; reconciliation decides it. */
  PAYOUT_IN_PROGRESS: { retryable: false },
  PAYOUT_ALREADY_SETTLED: { retryable: false },
  TX_BUILD_FAILED: { retryable: true },
  /** Reconciliation found an intent that never got a transaction hash. */
  TX_NOT_SUBMITTED: { retryable: true },
  TX_FAILED_ON_CHAIN: { retryable: true },
  PAYOUT_FAILED: { retryable: true },
} as const satisfies Record<string, { retryable: boolean }>;

export type SettlementRejectionCode = keyof typeof SETTLEMENT_REJECTION_REASONS;

export interface SettlementRejectionInput {
  tradeId: string;
  kind: PayoutKind;
  reasonCode: SettlementRejectionCode;
  message: string;
  milestoneIndex?: number | null;
  requestedBy?: string | null;
  idempotencyKey?: string | null;
  /** Extra context, e.g. `{ currentStatus: "FUNDED" }`. No secrets or XDR. */
  details?: Record<string, string | number | boolean | null>;
}

export interface SettlementRejectionFilter {
  tradeId?: string;
  reasonCode?: SettlementRejectionCode;
  limit?: number;
}

export class SettlementRejectionService {
  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  /**
   * Logs, counts and stores one rejection.
   *
   * Never throws: this is diagnostics, and a failure here must not change the
   * response to the caller or the state of the payout. Callers on the request
   * path therefore do not need to await it.
   */
  async record(input: SettlementRejectionInput): Promise<void> {
    const { retryable } = SETTLEMENT_REJECTION_REASONS[input.reasonCode];
    const message = input.message.slice(0, 2000);

    try {
      appLogger.warn({ ...input, message, retryable }, "Settlement attempt rejected");
      recordSettlementRejection(input.kind, input.reasonCode);
      await this.prisma.settlementRejection.create({
        data: {
          tradeId: input.tradeId,
          kind: input.kind,
          milestoneIndex: input.milestoneIndex ?? null,
          reasonCode: input.reasonCode,
          message,
          retryable,
          requestedBy: input.requestedBy ?? null,
          // The key can be a caller-supplied header longer than the column.
          idempotencyKey: input.idempotencyKey?.slice(0, 255) ?? null,
          details: (input.details ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
    } catch (error) {
      appLogger.error(
        { error, tradeId: input.tradeId, reasonCode: input.reasonCode },
        "Failed to persist settlement rejection",
      );
    }
  }

  /** Lists rejections, newest first. */
  async list({ tradeId, reasonCode, limit = 50 }: SettlementRejectionFilter = {}): Promise<
    SettlementRejection[]
  > {
    return this.prisma.settlementRejection.findMany({
      where: { tradeId, reasonCode },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
    });
  }
}

export const settlementRejectionService = new SettlementRejectionService();
