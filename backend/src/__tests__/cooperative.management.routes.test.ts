import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { CooperativeRole, PrismaClient } from "@prisma/client";
import { Keypair } from "@stellar/stellar-sdk";
import { createCooperativeRouter } from "../routes/cooperative.routes";
import { AuthService } from "../services/auth.service";
import { errorHandler } from "../middleware/errorHandler";

jest.mock("../services/auth.service", () => ({
  AuthService: {
    validateToken: jest.fn(async (token: string) => require("jsonwebtoken").decode(token)),
    isTokenRevoked: jest.fn().mockResolvedValue(false),
  },
}));

const COOP = "coop-pilot-test";
const ADMIN = Keypair.random().publicKey();
const MEMBER = Keypair.random().publicKey();
const OUTSIDER = Keypair.random().publicKey();

function createPrisma() {
  const prisma = {
    cooperative: {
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

function createToken(walletAddress: string) {
  return jwt.sign({
    walletAddress,
    jti: `management-${walletAddress}`,
    iss: process.env.JWT_ISSUER,
    aud: process.env.JWT_AUDIENCE,
    nbf: Math.floor(Date.now() / 1000) - 1,
  }, process.env.JWT_SECRET!, { algorithm: "HS256" });
}

describe("cooperative member management API (#779)", () => {
  const originalEnv = { ...process.env };
  let prisma: ReturnType<typeof createPrisma>;
  let app: express.Application;
  let token: string;

  beforeEach(() => {
    process.env.JWT_SECRET = "test-secret-at-least-32-characters-long";
    process.env.JWT_ISSUER = "amana";
    process.env.JWT_AUDIENCE = "amana-api";
    delete process.env.ADMIN_STELLAR_PUBKEYS;
    delete process.env.COOPERATIVE_ADMINS;
    token = createToken(ADMIN);
    prisma = createPrisma();
    prisma.cooperative.findUnique.mockImplementation(async ({ select }: any) => {
      if (select?.invitations) {
        return {
          id: COOP,
          name: "Northern Farmers",
          members: [{ id: 1, walletAddress: ADMIN.toLowerCase(), role: "ADMIN" }],
          invitations: [],
        };
      }
      if (select?.members) return { id: COOP, members: [{ role: CooperativeRole.ADMIN }] };
      return { id: COOP };
    });
    prisma.cooperativeMember.findUnique.mockImplementation(async ({ where }: any) => {
      const wallet = where?.cooperativeId_walletAddress?.walletAddress;
      return wallet === ADMIN.toLowerCase() ? { role: CooperativeRole.ADMIN } : null;
    });
    prisma.cooperativeInvitation.findFirst.mockResolvedValue(null);
    prisma.cooperativeInvitation.create.mockImplementation(async ({ data }: any) => ({
      id: 3,
      ...data,
      status: "PENDING",
    }));
    prisma.cooperative.findMany.mockResolvedValue([{ id: COOP, name: "Northern Farmers", region: "Kaduna" }]);
    app = express();
    app.use(express.json());
    app.use("/cooperatives", createCooperativeRouter(prisma));
    app.use(errorHandler);
    jest.spyOn(AuthService, "isTokenRevoked").mockResolvedValue(false);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it("requires authentication and denies non-admin members", async () => {
    expect((await request(app).get(`/cooperatives/${COOP}/management`)).status).toBe(401);
    const outsiderToken = createToken(OUTSIDER);
    prisma.cooperative.findUnique.mockResolvedValueOnce({ id: COOP, members: [] } as any);
    const denied = await request(app)
      .get(`/cooperatives/${COOP}/management`)
      .set("Authorization", `Bearer ${outsiderToken}`);
    expect(denied.status).toBe(403);
  });

  it("uses a persisted member role over a stale legacy admin allowlist entry", async () => {
    process.env.COOPERATIVE_ADMINS = `${COOP}:${ADMIN}`;
    prisma.cooperative.findUnique.mockResolvedValueOnce({
      id: COOP,
      members: [{ role: CooperativeRole.MEMBER }],
    } as any);

    const res = await request(app)
      .get(`/cooperatives/${COOP}/management`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(403);
  });

  it("serves persisted members and pending invites to an authenticated cooperative admin", async () => {
    const res = await request(app)
      .get(`/cooperatives/${COOP}/management`)
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.members[0].role).toBe("ADMIN");
    expect(res.body.invitations).toEqual([]);
  });

  it("lists only cooperatives whose persisted roster grants the caller admin access", async () => {
    prisma.cooperative.findMany.mockResolvedValue([{
      id: COOP,
      name: "Northern Farmers",
      region: "Kaduna",
      members: [{ role: CooperativeRole.ADMIN }],
    }] as any);

    const res = await request(app)
      .get("/cooperatives/mine")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([{ id: COOP, name: "Northern Farmers", region: "Kaduna" }]);
  });

  it("validates wallet and role input before writing an invitation", async () => {
    const invalidWallet = await request(app)
      .post(`/cooperatives/${COOP}/invitations`)
      .set("Authorization", `Bearer ${token}`)
      .send({ walletAddress: "not-a-stellar-key", role: "MEMBER" });
    expect(invalidWallet.status).toBe(400);

    const invalidRole = await request(app)
      .post(`/cooperatives/${COOP}/invitations`)
      .set("Authorization", `Bearer ${token}`)
      .send({ walletAddress: MEMBER, role: "OWNER" });
    expect(invalidRole.status).toBe(400);
    expect(prisma.cooperativeInvitation.create).not.toHaveBeenCalled();
  });

  it("persists an invitation for the server-resolved cooperative and returns 201", async () => {
    const res = await request(app)
      .post(`/cooperatives/${COOP}/invitations`)
      .set("Authorization", `Bearer ${token}`)
      .send({ walletAddress: MEMBER, role: CooperativeRole.MEMBER });

    expect(res.status).toBe(201);
    expect(prisma.cooperativeInvitation.create).toHaveBeenCalledWith({
      data: {
        cooperativeId: COOP,
        walletAddress: MEMBER.toLowerCase(),
        role: "MEMBER",
        invitedBy: ADMIN.toLowerCase(),
      },
    });
  });

  it("lists only pending invitations addressed to the authenticated wallet", async () => {
    prisma.cooperativeInvitation.findMany.mockResolvedValue([{ id: 8, walletAddress: MEMBER.toLowerCase() }]);
    const inviteeToken = createToken(MEMBER);

    const res = await request(app)
      .get("/cooperatives/invitations/mine")
      .set("Authorization", `Bearer ${inviteeToken}`);

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([{ id: 8, walletAddress: MEMBER.toLowerCase() }]);
    expect(prisma.cooperativeInvitation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { walletAddress: MEMBER.toLowerCase(), status: "PENDING" },
    }));
  });

  it("accepts an invitation only for its intended wallet and creates the matching role", async () => {
    const invitation = {
      id: 8,
      cooperativeId: COOP,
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
        create: jest.fn().mockResolvedValue({ ...invitation }),
      },
    };
    prisma.$transaction.mockImplementation((operation: any) => operation(tx));

    const inviteeToken = createToken(MEMBER);
    const res = await request(app)
      .post(`/cooperatives/${COOP}/invitations/8/accept`)
      .set("Authorization", `Bearer ${inviteeToken}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ACCEPTED");
    expect(tx.cooperativeMember.create).toHaveBeenCalledWith({
      data: { cooperativeId: COOP, walletAddress: MEMBER.toLowerCase(), role: CooperativeRole.ADMIN },
    });

    tx.cooperativeInvitation.findUnique.mockResolvedValueOnce(invitation);
    const outsiderToken = createToken(OUTSIDER);
    const forbidden = await request(app)
      .post(`/cooperatives/${COOP}/invitations/8/accept`)
      .set("Authorization", `Bearer ${outsiderToken}`);
    expect(forbidden.status).toBe(403);
  });

  it("returns an explicit server error when invitation persistence fails", async () => {
    prisma.cooperativeInvitation.create.mockRejectedValueOnce(new Error("database unavailable"));
    const res = await request(app)
      .post(`/cooperatives/${COOP}/invitations`)
      .set("Authorization", `Bearer ${token}`)
      .send({ walletAddress: MEMBER, role: CooperativeRole.MEMBER });

    expect(res.status).toBe(500);
  });

  it("allows an authenticated cooperative admin to change an existing member role", async () => {
    const tx = {
      cooperativeMember: {
        findUnique: jest.fn().mockResolvedValue({ role: CooperativeRole.MEMBER }),
        count: jest.fn(),
        update: jest.fn().mockResolvedValue({
          cooperativeId: COOP,
          walletAddress: MEMBER.toLowerCase(),
          role: CooperativeRole.ADMIN,
        }),
      },
    };
    prisma.$transaction.mockImplementation((operation: any) => operation(tx));

    const res = await request(app)
      .patch(`/cooperatives/${COOP}/members/${MEMBER}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ role: CooperativeRole.ADMIN });

    expect(res.status).toBe(200);
    expect(res.body.role).toBe("ADMIN");
    expect(tx.cooperativeMember.update).toHaveBeenCalledWith({
      where: { cooperativeId_walletAddress: { cooperativeId: COOP, walletAddress: MEMBER.toLowerCase() } },
      data: { role: CooperativeRole.ADMIN },
    });
  });

  it("denies invitations and role changes from a non-admin member", async () => {
    prisma.cooperative.findUnique.mockResolvedValue({
      id: COOP,
      members: [{ role: CooperativeRole.MEMBER }],
    } as any);
    const memberToken = createToken(MEMBER);

    const invite = await request(app)
      .post(`/cooperatives/${COOP}/invitations`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ walletAddress: OUTSIDER, role: CooperativeRole.MEMBER });
    expect(invite.status).toBe(403);

    const roleChange = await request(app)
      .patch(`/cooperatives/${COOP}/members/${OUTSIDER}`)
      .set("Authorization", `Bearer ${memberToken}`)
      .send({ role: CooperativeRole.ADMIN });
    expect(roleChange.status).toBe(403);
    expect(prisma.cooperativeInvitation.create).not.toHaveBeenCalled();
  });

  it("rejects an invalid role on role change before any write", async () => {
    const res = await request(app)
      .patch(`/cooperatives/${COOP}/members/${MEMBER}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ role: "OWNER" });

    expect(res.status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("does not grant access based on an unregistered client-supplied cooperative id", async () => {
    prisma.cooperative.findUnique.mockResolvedValueOnce(null);
    const res = await request(app)
      .get("/cooperatives/another-cooperative/management")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(404);
  });
});
