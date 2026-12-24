import crypto from "crypto";
import { CooperativeRole, Prisma, PrismaClient } from "@prisma/client";
import { StrKey } from "@stellar/stellar-sdk";
import { AppError, ErrorCode } from "../errors/errorCodes";
import { getAdminAllowlistLowercase } from "../lib/accessControl";
import { getCooperativeAdminCooperativeIds, isCooperativeAdmin } from "../lib/cooperativeAccess";
import { prisma as defaultPrisma } from "../lib/db";
import { appLogger } from "../middleware/logger";
import { PilotRegisterInput } from "../schemas/cooperative.schemas";

export interface PilotCooperativeRecord {
  id: string;
  name: string;
  adminWallet: string;
  contactEmail: string;
  region: string;
  description?: string;
  estimatedMembers?: number;
  trialPeriod: boolean;
  isTrialPeriod: boolean;
  trialDays: number;
  trialEndsAt: string;
  status: "PENDING" | "ACTIVE";
  createdAt: string;
  updatedAt: string;
}

function isValidWallet(wallet: string): boolean {
  return StrKey.isValidEd25519PublicKey(wallet.trim().toUpperCase());
}

function isPrismaCode(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

function assertValidCooperativeRole(role: CooperativeRole): void {
  if (role !== CooperativeRole.MEMBER && role !== CooperativeRole.ADMIN) {
    throw new AppError(ErrorCode.VALIDATION_ERROR, "Invalid cooperative role", 400);
  }
}

function forbiddenAdmin(): AppError {
  return new AppError(ErrorCode.AUTH_ERROR, "Forbidden: cooperative admin access required", 403);
}

function toPilotRecord(record: {
  id: string;
  name: string;
  adminWallet: string;
  contactEmail: string;
  region: string;
  description: string | null;
  estimatedMembers: number | null;
  trialPeriod: boolean;
  trialDays: number;
  trialEndsAt: Date;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}): PilotCooperativeRecord {
  return {
    ...record,
    description: record.description ?? undefined,
    estimatedMembers: record.estimatedMembers ?? undefined,
    isTrialPeriod: record.trialPeriod,
    status: record.status === "PENDING" ? "PENDING" : "ACTIVE",
    trialEndsAt: record.trialEndsAt.toISOString(),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

export class CooperativeService {
  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  async registerPilotCooperative(input: PilotRegisterInput): Promise<PilotCooperativeRecord> {
    if (!isValidWallet(input.adminWallet)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, "Valid Stellar admin wallet address is required", 400);
    }

    const now = new Date();
    const trialDays = 90;
    const trialEndsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
    const id = `coop-pilot-${crypto.randomUUID()}`;
    try {
      const record = await this.prisma.cooperative.create({
        data: {
          id,
          name: input.name.trim(),
          adminWallet: input.adminWallet.trim().toLowerCase(),
          contactEmail: input.contactEmail.trim().toLowerCase(),
          region: input.region.trim(),
          description: input.description?.trim() || null,
          estimatedMembers: input.estimatedMembers,
          trialPeriod: true,
          trialDays,
          trialEndsAt,
          status: "ACTIVE",
          members: {
            create: {
              walletAddress: input.adminWallet.trim().toLowerCase(),
              role: CooperativeRole.ADMIN,
            },
          },
        },
      });
      return toPilotRecord(record);
    } catch (error) {
      if (isPrismaCode(error, "P2002")) {
        throw new AppError(ErrorCode.DOMAIN_ERROR, "Cooperative registration conflicts with an existing record", 409);
      }
      throw error;
    }
  }

  async getPilotCooperative(id: string): Promise<PilotCooperativeRecord | null> {
    const record = await this.prisma.cooperative.findUnique({ where: { id } });
    return record ? toPilotRecord(record) : null;
  }

  async listPilotCooperatives(): Promise<PilotCooperativeRecord[]> {
    const records = await this.prisma.cooperative.findMany({ orderBy: { createdAt: "desc" } });
    return records.map(toPilotRecord);
  }

  async listManagedCooperatives(walletAddress: string) {
    const wallet = walletAddress.trim().toLowerCase();
    const isGlobalAdmin = getAdminAllowlistLowercase().has(wallet);
    const legacyAdminIds = getCooperativeAdminCooperativeIds(wallet);
    const cooperatives = await this.prisma.cooperative.findMany({
      where: isGlobalAdmin
        ? undefined
        : {
          OR: [
            { members: { some: { walletAddress: wallet, role: CooperativeRole.ADMIN } } },
            { id: { in: legacyAdminIds } },
          ],
        },
      select: {
        id: true,
        name: true,
        region: true,
        members: { where: { walletAddress: wallet }, select: { role: true } },
      },
      orderBy: { name: "asc" },
    });
    return cooperatives
      .filter((cooperative) =>
        isGlobalAdmin ||
        cooperative.members.some((member) => member.role === CooperativeRole.ADMIN) ||
        (cooperative.members.length === 0 && legacyAdminIds.includes(cooperative.id)),
      )
      .map(({ members: _members, ...cooperative }) => cooperative);
  }

  async getManagement(cooperativeId: string) {
    const cooperative = await this.prisma.cooperative.findUnique({
      where: { id: cooperativeId },
      select: {
        id: true,
        name: true,
        members: { orderBy: [{ role: "asc" }, { walletAddress: "asc" }] },
        invitations: {
          where: { status: "PENDING" },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!cooperative) {
      throw new AppError(ErrorCode.NOT_FOUND, "Cooperative not found", 404);
    }
    return cooperative;
  }

  /**
   * Fail-closed check that `actorAddress` may administer `cooperativeId`.
   * Durable membership is authoritative; the pilot env allowlist is only a
   * fallback when the actor has no persisted membership row, matching the
   * route middleware in cooperative.middleware.ts.
   */
  private async assertCooperativeAdmin(cooperativeId: string, actorAddress: string | undefined): Promise<string> {
    const actor = actorAddress?.trim().toLowerCase();
    if (!actor) throw forbiddenAdmin();
    if (getAdminAllowlistLowercase().has(actor)) return actor;

    const membership = await this.prisma.cooperativeMember.findUnique({
      where: { cooperativeId_walletAddress: { cooperativeId, walletAddress: actor } },
      select: { role: true },
    });
    if (membership) {
      if (membership.role !== CooperativeRole.ADMIN) throw forbiddenAdmin();
      return actor;
    }
    if (isCooperativeAdmin(cooperativeId, actor)) return actor;
    throw forbiddenAdmin();
  }

  async inviteMember(cooperativeId: string, invitedBy: string, walletAddress: string, role: CooperativeRole) {
    const wallet = walletAddress.trim().toLowerCase();
    if (!isValidWallet(wallet)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, "Valid Stellar wallet address is required", 400);
    }
    assertValidCooperativeRole(role);
    if (!await this.prisma.cooperative.findUnique({ where: { id: cooperativeId }, select: { id: true } })) {
      throw new AppError(ErrorCode.NOT_FOUND, "Cooperative not found", 404);
    }
    const inviter = await this.assertCooperativeAdmin(cooperativeId, invitedBy);
    if (await this.prisma.cooperativeMember.findUnique({
      where: { cooperativeId_walletAddress: { cooperativeId, walletAddress: wallet } },
    })) {
      throw new AppError(ErrorCode.DOMAIN_ERROR, "Wallet is already a cooperative member", 409);
    }
    if (await this.prisma.cooperativeInvitation.findFirst({
      where: { cooperativeId, walletAddress: wallet, status: "PENDING" },
    })) {
      throw new AppError(ErrorCode.DOMAIN_ERROR, "A pending invitation already exists for this wallet", 409);
    }
    try {
      const invitation = await this.prisma.cooperativeInvitation.create({
        data: {
          cooperativeId,
          walletAddress: wallet,
          role,
          invitedBy: inviter,
        },
      });
      appLogger.info(
        { audit: true, eventType: "COOPERATIVE_INVITATION_CREATED", cooperativeId, role },
        "Cooperative invitation created",
      );
      return invitation;
    } catch (error) {
      if (isPrismaCode(error, "P2002")) {
        throw new AppError(ErrorCode.DOMAIN_ERROR, "A pending invitation already exists for this wallet", 409);
      }
      throw error;
    }
  }

  async listMyInvitations(walletAddress: string) {
    return this.prisma.cooperativeInvitation.findMany({
      where: {
        walletAddress: walletAddress.trim().toLowerCase(),
        status: "PENDING",
      },
      select: {
        id: true,
        cooperativeId: true,
        walletAddress: true,
        role: true,
        status: true,
        invitedBy: true,
        createdAt: true,
        cooperative: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async acceptInvitation(cooperativeId: string, invitationId: number, walletAddress: string) {
    const wallet = walletAddress.trim().toLowerCase();
    if (!Number.isInteger(invitationId) || invitationId <= 0) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, "Invalid cooperative invitation id", 400);
    }
    if (!isValidWallet(wallet)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, "Valid Stellar wallet address is required", 400);
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.cooperativeInvitation.findUnique({
          where: { id: invitationId },
        });
        if (!invitation || invitation.cooperativeId !== cooperativeId) {
          throw new AppError(ErrorCode.NOT_FOUND, "Cooperative invitation not found", 404);
        }
        if (invitation.walletAddress.trim().toLowerCase() !== wallet) {
          throw new AppError(ErrorCode.AUTH_ERROR, "This invitation belongs to another wallet", 403);
        }
        if (invitation.status !== "PENDING") {
          throw new AppError(ErrorCode.DOMAIN_ERROR, "Cooperative invitation is no longer pending", 409);
        }
        assertValidCooperativeRole(invitation.role);

        const existingMember = await tx.cooperativeMember.findUnique({
          where: { cooperativeId_walletAddress: { cooperativeId, walletAddress: wallet } },
        });
        if (existingMember) {
          throw new AppError(ErrorCode.DOMAIN_ERROR, "Wallet is already a cooperative member", 409);
        }

        await tx.cooperativeMember.create({
          data: { cooperativeId, walletAddress: wallet, role: invitation.role },
        });
        return tx.cooperativeInvitation.update({
          where: { id: invitationId },
          data: { status: "ACCEPTED" },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (isPrismaCode(error, "P2002") || isPrismaCode(error, "P2034")) {
        throw new AppError(ErrorCode.DOMAIN_ERROR, "Cooperative invitation has already been accepted", 409);
      }
      throw error;
    }
  }

  async changeMemberRole(
    cooperativeId: string,
    walletAddress: string,
    role: CooperativeRole,
    actorAddress: string,
  ) {
    const wallet = walletAddress.trim().toLowerCase();
    if (!isValidWallet(wallet)) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, "Valid Stellar wallet address is required", 400);
    }
    assertValidCooperativeRole(role);
    if (!await this.prisma.cooperative.findUnique({ where: { id: cooperativeId }, select: { id: true } })) {
      throw new AppError(ErrorCode.NOT_FOUND, "Cooperative not found", 404);
    }
    await this.assertCooperativeAdmin(cooperativeId, actorAddress);
    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const member = await tx.cooperativeMember.findUnique({
          where: { cooperativeId_walletAddress: { cooperativeId, walletAddress: wallet } },
        });
        if (!member) {
          throw new AppError(ErrorCode.NOT_FOUND, "Cooperative member not found", 404);
        }
        if (member.role === CooperativeRole.ADMIN && role === CooperativeRole.MEMBER) {
          const adminCount = await tx.cooperativeMember.count({
            where: { cooperativeId, role: CooperativeRole.ADMIN },
          });
          if (adminCount <= 1) {
            throw new AppError(ErrorCode.DOMAIN_ERROR, "The last cooperative admin cannot be demoted", 409);
          }
        }
        return tx.cooperativeMember.update({
          where: { cooperativeId_walletAddress: { cooperativeId, walletAddress: wallet } },
          data: { role },
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      appLogger.info(
        { audit: true, eventType: "COOPERATIVE_ROLE_CHANGED", cooperativeId, role },
        "Cooperative member role changed",
      );
      return updated;
    } catch (error) {
      if (isPrismaCode(error, "P2034")) {
        throw new AppError(ErrorCode.DOMAIN_ERROR, "Cooperative roles changed concurrently; retry the request", 409);
      }
      throw error;
    }
  }
}

export const cooperativeService = new CooperativeService();
