-- Idempotent notification delivery (issue #700).
--
-- BullMQ re-runs a job whose worker died before acknowledging it. These unique
-- keys make the second run collide in the database instead of notifying twice.
-- Additive only: existing notifications keep a NULL "deliveryKey".
ALTER TABLE "InAppNotification" ADD COLUMN "deliveryKey" VARCHAR(64);

CREATE UNIQUE INDEX "InAppNotification_deliveryKey_key" ON "InAppNotification"("deliveryKey");

CREATE TABLE "NotificationDelivery" (
    "id" SERIAL NOT NULL,
    "deliveryKey" VARCHAR(64) NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'IN_PROGRESS',
    "jobId" VARCHAR(255),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NotificationDelivery_deliveryKey_key" ON "NotificationDelivery"("deliveryKey");

-- Lets operators find sends whose outcome was never recorded.
CREATE INDEX "NotificationDelivery_status_updatedAt_idx" ON "NotificationDelivery"("status", "updatedAt");
