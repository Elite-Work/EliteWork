import { CooperativeRole, PrismaClient } from "@prisma/client";
import { Keypair } from "@stellar/stellar-sdk";
import { CooperativeService } from "../cooperative.service";

const ADMIN = Keypair.random().publicKey();
const MEMBER = Keypair.random().publicKey();

function createPrisma() {
  const prisma = {
    cooperative: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
    },
    cooperativeMember: {
      findUnique: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    cooperativeInvitation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  return prisma as unknown as PrismaClient & typeof prisma;
}

describe("CooperativeService (#779)", () => {
  it("persists pilot registration and seeds its admin membership atomically", async () => {
    const prisma = createPrisma();
    const date = new Date("2026-01-01T00:00:00.000Z");
    prisma.cooperative.create.mockImplementation(async ({ data }: any) => ({
      ...data,
      description: data.description,
      estimatedMembers: data.estimatedMembers,
      createdAt: date,
      updatedAt: date,
    }));

    const record = await new CooperativeService(prisma).registerPilotCooperative({
      name: "Northern Farmers",
      adminWallet: ADMIN,
      contactEmail: "ADMIN@example.com",
      region: "Kaduna",
    });

    expect(prisma.cooperative.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        adminWallet: ADMIN.toLowerCase(),
        members: { create: { walletAddress: ADMIN.toLowerCase(), role: CooperativeRole.ADMIN } },
      }),
    }));
    expect(record.trialPeriod).toBe(true);
    expect(record.adminWallet).toBe(ADMIN.toLowerCase());
  });

  it("rejects invalid Stellar wallet addresses instead of persisting an admin", async () => {
    const prisma = createPrisma();
    await expect(new CooperativeService(prisma).registerPilotCooperative({
      name: "Coop",
      adminWallet: "not-a-wallet",
      contactEmail: "admin@example.com",
      region: "Kaduna",
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.cooperative.create).not.toHaveBeenCalled();
  });

  it("creates a durable pending invitation with normalized wallet and selected role", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });
    prisma.cooperativeMember.findUnique.mockImplementation(async ({ where }: any) => {
      const wallet = where?.cooperativeId_walletAddress?.walletAddress;
      return wallet === ADMIN.toLowerCase() ? { role: CooperativeRole.ADMIN } : null;
    });
    prisma.cooperativeInvitation.findFirst.mockResolvedValue(null);
    prisma.cooperativeInvitation.create.mockImplementation(async ({ data }: any) => data);

    await new CooperativeService(prisma).inviteMember("coop-pilot-a", ADMIN, MEMBER, CooperativeRole.ADMIN);

    expect(prisma.cooperativeInvitation.create).toHaveBeenCalledWith({
      data: {
        cooperativeId: "coop-pilot-a",
        walletAddress: MEMBER.toLowerCase(),
        role: CooperativeRole.ADMIN,
        invitedBy: ADMIN.toLowerCase(),
      },
    });
  });

  it("returns a conflict when inviting an existing member", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });
    prisma.cooperativeMember.findUnique.mockImplementation(async ({ where }: any) => {
      const wallet = where?.cooperativeId_walletAddress?.walletAddress;
      return wallet === ADMIN.toLowerCase() ? { role: CooperativeRole.ADMIN } : { id: 1 };
    });

    await expect(new CooperativeService(prisma).inviteMember(
      "coop-pilot-a", ADMIN, MEMBER, CooperativeRole.MEMBER,
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.cooperativeInvitation.create).not.toHaveBeenCalled();
  });

  it("returns a conflict when a pending invitation already exists", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });
    prisma.cooperativeMember.findUnique.mockImplementation(async ({ where }: any) => {
      const wallet = where?.cooperativeId_walletAddress?.walletAddress;
      return wallet === ADMIN.toLowerCase() ? { role: CooperativeRole.ADMIN } : null;
    });
    prisma.cooperativeInvitation.findFirst.mockResolvedValue({ id: 2 });

    await expect(new CooperativeService(prisma).inviteMember(
      "coop-pilot-a", ADMIN, MEMBER, CooperativeRole.MEMBER,
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(prisma.cooperativeInvitation.create).not.toHaveBeenCalled();
  });

  it("accepts a pending invitation for its target wallet in one transaction", async () => {
    const prisma = createPrisma();
    const invitation = {
      id: 4,
      cooperativeId: "coop-pilot-a",
      walletAddress: MEMBER.toLowerCase(),
      role: CooperativeRole.ADMIN,
      status: "PENDING",
    };
    const tx = {
      cooperativeInvitation: {
        findUnique: jest.fn().mockResolvedValue(invitation),
        update: jest.fn().mockResolvedValue({ ...invitation, status: "ACCEPTED" }),
      },
      cooperativeMember: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    prisma.$transaction.mockImplementation((operation: any) => operation(tx));

    await expect(new CooperativeService(prisma).acceptInvitation(
      "coop-pilot-a",
      invitation.id,
      MEMBER,
    )).resolves.toMatchObject({ status: "ACCEPTED" });

    expect(tx.cooperativeMember.create).toHaveBeenCalledWith({
      data: {
        cooperativeId: "coop-pilot-a",
        walletAddress: MEMBER.toLowerCase(),
        role: CooperativeRole.ADMIN,
      },
    });
    expect(tx.cooperativeInvitation.update).toHaveBeenCalledWith({
      where: { id: invitation.id },
      data: { status: "ACCEPTED" },
    });
  });

  it("does not allow another wallet to accept an invitation", async () => {
    const prisma = createPrisma();
    prisma.$transaction.mockImplementation((operation: any) =>
      operation({
        cooperativeInvitation: {
          findUnique: jest.fn().mockResolvedValue({
            id: 4,
            cooperativeId: "coop-pilot-a",
            walletAddress: MEMBER.toLowerCase(),
            role: CooperativeRole.MEMBER,
            status: "PENDING",
          }),
          update: jest.fn(),
        },
        cooperativeMember: {
          findUnique: jest.fn(),
          create: jest.fn(),
        },
      }),
    );

    await expect(new CooperativeService(prisma).acceptInvitation(
      "coop-pilot-a",
      4,
      ADMIN,
    )).rejects.toMatchObject({ statusCode: 403 });
  });

  it("prevents demoting the last admin", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });
    prisma.cooperativeMember.findUnique.mockResolvedValue({ role: CooperativeRole.ADMIN });
    const tx = {
      cooperativeMember: {
        findUnique: jest.fn().mockResolvedValue({ role: CooperativeRole.ADMIN }),
        count: jest.fn().mockResolvedValue(1),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation((callback: any) => callback(tx));

    await expect(new CooperativeService(prisma).changeMemberRole(
      "coop-pilot-a", ADMIN, CooperativeRole.MEMBER, ADMIN,
    )).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.cooperativeMember.update).not.toHaveBeenCalled();
  });

  it("rejects invitations from a non-admin member", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });
    prisma.cooperativeMember.findUnique.mockResolvedValue({ role: CooperativeRole.MEMBER });

    await expect(new CooperativeService(prisma).inviteMember(
      "coop-pilot-a", ADMIN, MEMBER, CooperativeRole.ADMIN,
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(prisma.cooperativeInvitation.create).not.toHaveBeenCalled();
  });

  it("rejects a role change from a non-admin actor", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });
    prisma.cooperativeMember.findUnique.mockResolvedValue({ role: CooperativeRole.MEMBER });

    await expect(new CooperativeService(prisma).changeMemberRole(
      "coop-pilot-a", MEMBER, CooperativeRole.ADMIN, ADMIN,
    )).rejects.toMatchObject({ statusCode: 403 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("rejects an unknown role value before any write", async () => {
    const prisma = createPrisma();
    prisma.cooperative.findUnique.mockResolvedValue({ id: "coop-pilot-a" });

    await expect(new CooperativeService(prisma).inviteMember(
      "coop-pilot-a", ADMIN, MEMBER, "OWNER" as unknown as CooperativeRole,
    )).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.cooperativeInvitation.create).not.toHaveBeenCalled();
  });
});
