/**
 * Retention policy for uploaded proof-of-delivery media.
 *
 * Evidence is available for EVIDENCE_METADATA_RETENTION_DAYS after upload. The
 * window is suspended ("held") while the trade is under an active dispute, so a
 * mediator never loses the proof they are ruling on. The hold lifts as soon as
 * the dispute is settled.
 */

import { DisputeStatus, TradeStatus } from "@prisma/client";
import { runtimeEnvValue } from "../config/env";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface EvidenceRetentionDecision {
    /** True when the media must no longer be served. */
    expired: boolean;
    /** True when the window has elapsed but an active dispute keeps the media available. */
    held: boolean;
    retentionDays: number;
    /** When the retention window ends (or ended). */
    expiresAt: Date;
}

export function hasActiveDispute(
    tradeStatus?: string | null,
    disputeStatus?: string | null,
): boolean {
    return (
        tradeStatus === TradeStatus.DISPUTED ||
        disputeStatus === DisputeStatus.OPEN ||
        disputeStatus === DisputeStatus.UNDER_REVIEW
    );
}

/** Media uploaded exactly `retentionDays` ago is still available; anything older is not. */
export function evaluateEvidenceRetention(
    createdAt: Date,
    disputeActive = false,
    now = Date.now(),
): EvidenceRetentionDecision {
    const retentionDays = runtimeEnvValue("EVIDENCE_METADATA_RETENTION_DAYS");
    const expiresAt = new Date(createdAt.getTime() + retentionDays * DAY_MS);
    const elapsed = now > expiresAt.getTime();
    return {
        expired: elapsed && !disputeActive,
        held: elapsed && disputeActive,
        retentionDays,
        expiresAt,
    };
}
