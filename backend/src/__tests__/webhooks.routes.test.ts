process.env.JWT_SECRET = "a".repeat(32);
process.env.JWT_ISSUER = "amana";
process.env.JWT_AUDIENCE = "amana-api";
process.env.DATABASE_URL = "postgres://dummy";

import request from "supertest";
import { Keypair } from "@stellar/stellar-sdk";
import { createApp } from "../app";
import { AuthService } from "../services/auth.service";
import { prisma } from "../lib/db";

// ── Typed mock factories ─────────────────────────────────────────────────────

type MockPrismaWebhookSubscription = {
  create: jest.Mock<Promise<object>, [object]>;
  findMany: jest.Mock<Promise<object[]>, [object]>;
  findUnique: jest.Mock<Promise<object | null>, [object]>;
  delete: jest.Mock<Promise<void>, [object]>;
};

type MockPrismaUser = {
  findUnique: jest.Mock<Promise<{ id: number; walletAddress: string } | null>, [object]>;
};

interface MockPrismaClient {
  webhookSubscription: MockPrismaWebhookSubscription;
  user: MockPrismaUser;
}

function createMockPrisma(): MockPrismaClient {
  return {
    webhookSubscription: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
  };
}

function createMockAuthService(): typeof AuthService {
  return {
    validateToken: jest.fn(),
    isTokenRevoked: jest.fn(),
  } as unknown as typeof AuthService;
}

// Apply mocks
const mockPrisma = createMockPrisma();
jest.mock("../lib/db", () => ({
  prisma: {
    webhookSubscription: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    user: { findUnique: jest.fn() },
  },
}));

jest.mock("../services/auth.service", () => ({
  AuthService: {
    validateToken: jest.fn(),
    isTokenRevoked: jest.fn(),
  },
}));

describe("Webhooks Routes", () => {
  let app: ReturnType<typeof createApp>;
  const mockWallet = Keypair.random().publicKey();
  const mockUserId = 1;

  beforeAll(() => {
    app = createApp();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.WEBHOOK_EGRESS_ALLOWLIST = "example.com";
  });

  afterAll(() => {
    delete process.env.WEBHOOK_EGRESS_ALLOWLIST;
  });

  describe("POST /webhooks", () => {
    it("should register a webhook with auto-generated secret", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: mockUserId,
        walletAddress: mockWallet.toLowerCase(),
      });

      (prisma.webhookSubscription.create as jest.Mock).mockResolvedValue({
        id: 1,
        url: "https://example.com/webhook",
        events: ["trade.created", "trade.completed"],
        secretHash: "hashedsecret123",
        isActive: true,
        userId: mockUserId,
        createdAt: new Date(),
      });

      const response = await request(app)
        .post("/webhooks")
        .set("Authorization", "Bearer valid.jwt.token")
        .send({
          url: "https://example.com/webhook",
          events: ["trade.created", "trade.completed"],
        });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("id");
      expect(response.body).toHaveProperty("secret");
      expect(response.body.url).toBe("https://example.com/webhook");
      expect(response.body.events).toEqual(["trade.created", "trade.completed"]);
      expect(prisma.webhookSubscription.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            url: "https://example.com/webhook",
            events: ["trade.created", "trade.completed"],
            userId: mockUserId,
          }),
        }),
      );
    });

    it("should register a webhook with provided secret", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: mockUserId,
        walletAddress: mockWallet.toLowerCase(),
      });

      (prisma.webhookSubscription.create as jest.Mock).mockResolvedValue({
        id: 2,
        url: "https://example.com/webhook",
        events: ["trade.created"],
        secretHash: "hashedcustomsecret",
        isActive: true,
        userId: mockUserId,
        createdAt: new Date(),
      });

      const response = await request(app)
        .post("/webhooks")
        .set("Authorization", "Bearer valid.jwt.token")
        .send({
          url: "https://example.com/webhook",
          events: ["trade.created"],
          secret: "custom-secret",
        });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty("secret");
      expect(prisma.webhookSubscription.create).toHaveBeenCalled();
    });

    it("should return 400 for invalid URL", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      const response = await request(app)
        .post("/webhooks")
        .set("Authorization", "Bearer valid.jwt.token")
        .send({
          url: "not-a-valid-url",
          events: ["trade.created"],
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBeDefined();
    });

    it("should return 400 for empty events array", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      const response = await request(app)
        .post("/webhooks")
        .set("Authorization", "Bearer valid.jwt.token")
        .send({
          url: "https://example.com/webhook",
          events: [],
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBeDefined();
    });

    it("should return 401 if not authenticated", async () => {
      const response = await request(app)
        .post("/webhooks")
        .send({
          url: "https://example.com/webhook",
          events: ["trade.created"],
        });

      expect(response.status).toBe(401);
    });

    it("rejects a destination outside the approved egress allowlist", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      const response = await request(app)
        .post("/webhooks")
        .set("Authorization", "Bearer valid.jwt.token")
        .send({
          url: "https://evil.example.net/webhook",
          events: ["trade.created"],
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe("WEBHOOK_DESTINATION_NOT_ALLOWED");
      expect(response.body.reason).toBe("not_allowlisted");
      expect(prisma.webhookSubscription.create).not.toHaveBeenCalled();
    });

    it("rejects private and loopback destinations", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      for (const url of [
        "https://localhost/webhook",
        "https://127.0.0.1/webhook",
        "https://169.254.169.254/latest/meta-data",
      ]) {
        const response = await request(app)
          .post("/webhooks")
          .set("Authorization", "Bearer valid.jwt.token")
          .send({ url, events: ["trade.created"] });
        expect(response.status).toBe(400);
        expect(response.body.code).toBe("WEBHOOK_DESTINATION_NOT_ALLOWED");
      }
      expect(prisma.webhookSubscription.create).not.toHaveBeenCalled();
    });

    it("rejects registration when no egress allowlist is configured", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);
      const previous = process.env.WEBHOOK_EGRESS_ALLOWLIST;
      delete process.env.WEBHOOK_EGRESS_ALLOWLIST;
      try {
        const response = await request(app)
          .post("/webhooks")
          .set("Authorization", "Bearer valid.jwt.token")
          .send({
            url: "https://example.com/webhook",
            events: ["trade.created"],
          });
        expect(response.status).toBe(400);
        expect(response.body.reason).toBe("not_allowlisted");
      } finally {
        process.env.WEBHOOK_EGRESS_ALLOWLIST = previous;
      }
    });
  });

  describe("GET /webhooks", () => {
    it("should list all webhooks for authenticated user", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: mockUserId,
        walletAddress: mockWallet.toLowerCase(),
      });

      (prisma.webhookSubscription.findMany as jest.Mock).mockResolvedValue([
        {
          id: 1,
          url: "https://example.com/webhook1",
          events: ["trade.created"],
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        {
          id: 2,
          url: "https://example.com/webhook2",
          events: ["trade.completed"],
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const response = await request(app)
        .get("/webhooks")
        .set("Authorization", "Bearer valid.jwt.token");

      expect(response.status).toBe(200);
      expect(response.body.webhooks).toHaveLength(2);
      expect(prisma.webhookSubscription.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: mockUserId },
        })
      );
    });

    it("should return 401 if not authenticated", async () => {
      const response = await request(app).get("/webhooks");

      expect(response.status).toBe(401);
    });
  });

  describe("DELETE /webhooks/:id", () => {
    it("should delete a webhook owned by the user", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: mockUserId,
        walletAddress: mockWallet.toLowerCase(),
      });

      (prisma.webhookSubscription.findUnique as jest.Mock).mockResolvedValue({
        id: 1,
        url: "https://example.com/webhook",
        events: ["trade.created"],
        secretHash: "hashedsecret",
        isActive: true,
        userId: mockUserId,
        createdAt: new Date(),
      });

      (prisma.webhookSubscription.delete as jest.Mock).mockResolvedValue({});

      const response = await request(app)
        .delete("/webhooks/1")
        .set("Authorization", "Bearer valid.jwt.token");

      expect(response.status).toBe(200);
      expect(response.body.message).toBe("Webhook deleted successfully");
      expect(prisma.webhookSubscription.delete).toHaveBeenCalledWith({
        where: { id: 1 },
      });
    });

    it("should return 404 if webhook not found", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: mockUserId,
        walletAddress: mockWallet.toLowerCase(),
      });

      (prisma.webhookSubscription.findUnique as jest.Mock).mockResolvedValue(null);

      const response = await request(app)
        .delete("/webhooks/999")
        .set("Authorization", "Bearer valid.jwt.token");

      expect(response.status).toBe(404);
      expect(response.body.error).toBe("Webhook not found");
    });

    it("should return 403 if webhook belongs to another user", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      (prisma.user.findUnique as jest.Mock).mockResolvedValue({
        id: mockUserId,
        walletAddress: mockWallet.toLowerCase(),
      });

      (prisma.webhookSubscription.findUnique as jest.Mock).mockResolvedValue({
        id: 1,
        url: "https://example.com/webhook",
        events: ["trade.created"],
        secretHash: "hashedsecret",
        isActive: true,
        userId: 999, // Different user
        createdAt: new Date(),
      });

      const response = await request(app)
        .delete("/webhooks/1")
        .set("Authorization", "Bearer valid.jwt.token");

      expect(response.status).toBe(403);
      expect(response.body.error).toBe("Forbidden");
    });

    it("should return 401 if not authenticated", async () => {
      const response = await request(app).delete("/webhooks/1");

      expect(response.status).toBe(401);
    });

    it("should return 400 for invalid webhook ID", async () => {
      (AuthService.validateToken as jest.Mock).mockResolvedValue({
        sub: mockWallet.toLowerCase(),
        walletAddress: mockWallet.toLowerCase(),
        jti: "test-jti",
      });
      (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);

      const response = await request(app)
        .delete("/webhooks/invalid")
        .set("Authorization", "Bearer valid.jwt.token");

      expect(response.status).toBe(400);
    });
  });
});