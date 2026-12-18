-- Structured reasons for rejected settlement attempts (issue #702).
--
-- Append-only diagnostics. Nothing in the settlement path reads this table, so
-- it can be dropped without affecting payouts.
CREATE TABLE "SettlementRejection" (
    "id" SERIAL NOT NULL,
    "tradeId" VARCHAR(255) NOT NULL,
    "kind" "PayoutKind" NOT NULL,
    "milestoneIndex" INTEGER,
    "reasonCode" VARCHAR(64) NOT NULL,
    "message" TEXT NOT NULL,
    "retryable" BOOLEAN NOT NULL,
    "requestedBy" VARCHAR(255),
    "idempotencyKey" VARCHAR(255),
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SettlementRejection_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SettlementRejection_tradeId_createdAt_idx" ON "SettlementRejection"("tradeId", "createdAt");

CREATE INDEX "SettlementRejection_reasonCode_createdAt_idx" ON "SettlementRejection"("reasonCode", "createdAt");
