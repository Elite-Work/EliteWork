CREATE TYPE "CooperativeRole" AS ENUM ('MEMBER', 'ADMIN');
CREATE TYPE "CooperativeInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED');

CREATE TABLE "Cooperative" (
    "id" VARCHAR(100) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "adminWallet" VARCHAR(56) NOT NULL,
    "contactEmail" VARCHAR(254) NOT NULL,
    "region" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "estimatedMembers" INTEGER,
    "trialPeriod" BOOLEAN NOT NULL DEFAULT true,
    "trialDays" INTEGER NOT NULL DEFAULT 90,
    "trialEndsAt" TIMESTAMP(3) NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Cooperative_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CooperativeMember" (
    "id" SERIAL NOT NULL,
    "cooperativeId" VARCHAR(100) NOT NULL,
    "walletAddress" VARCHAR(56) NOT NULL,
    "role" "CooperativeRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CooperativeMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CooperativeInvitation" (
    "id" SERIAL NOT NULL,
    "cooperativeId" VARCHAR(100) NOT NULL,
    "walletAddress" VARCHAR(56) NOT NULL,
    "role" "CooperativeRole" NOT NULL DEFAULT 'MEMBER',
    "status" "CooperativeInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "invitedBy" VARCHAR(56) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CooperativeInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CooperativeMember_cooperativeId_walletAddress_key"
    ON "CooperativeMember"("cooperativeId", "walletAddress");
CREATE INDEX "CooperativeMember_walletAddress_role_idx"
    ON "CooperativeMember"("walletAddress", "role");
CREATE UNIQUE INDEX "CooperativeInvitation_cooperativeId_walletAddress_status_key"
    ON "CooperativeInvitation"("cooperativeId", "walletAddress", "status");
CREATE INDEX "CooperativeInvitation_cooperativeId_status_createdAt_idx"
    ON "CooperativeInvitation"("cooperativeId", "status", "createdAt");
CREATE INDEX "Cooperative_adminWallet_idx" ON "Cooperative"("adminWallet");
CREATE INDEX "Cooperative_status_createdAt_idx" ON "Cooperative"("status", "createdAt");

ALTER TABLE "CooperativeMember"
    ADD CONSTRAINT "CooperativeMember_cooperativeId_fkey"
    FOREIGN KEY ("cooperativeId") REFERENCES "Cooperative"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CooperativeInvitation"
    ADD CONSTRAINT "CooperativeInvitation_cooperativeId_fkey"
    FOREIGN KEY ("cooperativeId") REFERENCES "Cooperative"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
