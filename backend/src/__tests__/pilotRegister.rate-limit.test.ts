import express from "express";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { Keypair } from "@stellar/stellar-sdk";
import { createCooperativeRouter } from "../routes/cooperative.routes";
import { createPublicIpRateLimiter } from "../lib/rateLimit";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { ErrorCode } from "../errors/errorCodes";
import { errorHandler } from "../middleware/errorHandler";

jest.mock("../services/trade.service");

const PRESET = {
  windowMs: 60_000,
  max: 2,
  message: "Too many pilot registration attempts, try again later.",
};

const PAYLOAD = {
  name: "Plateau Grain Growers",
  adminWallet: Keypair.random().publicKey(),
  contactEmail: "contact@plateaugrain.coop",
  region: "Jos",
};

function buildApp(preset = PRESET, trustProxy = false) {
  const app = express();
  const persisted: unknown[] = [];
  const prisma = {
    cooperative: {
      create: jest.fn(async ({ data }: any) => {
        const now = new Date();
        const record = { ...data, createdAt: now, updatedAt: now };
        persisted.push(record);
        return record;
      }),
    },
  } as unknown as PrismaClient;
  app.locals.persistedCooperatives = persisted;
  if (trustProxy) app.set("trust proxy", 1);
  app.use(express.json());
  const router = createCooperativeRouter(prisma, createPublicIpRateLimiter(preset));
  app.use("/cooperatives", router);
  app.use("/api/cooperatives", router);
  app.use(errorHandler);
  return app;
}

function register(app: express.Express, path = "/cooperatives/pilot-register") {
  return request(app).post(path);
}

describe("POST /cooperatives/pilot-register rate limit", () => {
  it("allows registrations up to the limit, then returns 429 without registering", async () => {
    const app = buildApp();

    await register(app).send(PAYLOAD).expect(201);
    await register(app).send(PAYLOAD).expect(201);
    const res = await register(app).send(PAYLOAD).expect(429);

    expect(res.body).toMatchObject({
      code: ErrorCode.RATE_LIMIT_EXCEEDED,
      message: PRESET.message,
      details: { limit: 2, windowMs: 60_000, retryAfterSeconds: 60 },
    });
    expect(app.locals.persistedCooperatives).toHaveLength(2);
  });

  it("counts invalid attempts against the quota", async () => {
    const app = buildApp({ ...PRESET, max: 1 });

    await register(app).send({ name: "" }).expect(400);
    await register(app).send(PAYLOAD).expect(429);
  });

  it("shares one quota across the mounted paths", async () => {
    const app = buildApp({ ...PRESET, max: 1 });

    await register(app).send(PAYLOAD).expect(201);
    await register(app, "/api/cooperatives/pilot-register").send(PAYLOAD).expect(429);
  });

  it("ignores a made-up X-Forwarded-For header when no proxy is trusted", async () => {
    const app = buildApp({ ...PRESET, max: 1 });

    await register(app).set("X-Forwarded-For", "203.0.113.1").send(PAYLOAD).expect(201);
    await register(app).set("X-Forwarded-For", "203.0.113.2").send(PAYLOAD).expect(429);
  });

  it("keys on the address added by the trusted proxy, not the caller's own entry", async () => {
    const app = buildApp({ ...PRESET, max: 1 }, true);

    await register(app).set("X-Forwarded-For", "1.1.1.1, 203.0.113.1").send(PAYLOAD).expect(201);
    await register(app).set("X-Forwarded-For", "2.2.2.2, 203.0.113.1").send(PAYLOAD).expect(429);
    await register(app).set("X-Forwarded-For", "1.1.1.1, 203.0.113.2").send(PAYLOAD).expect(201);
  });

  it("allows registration again once the window has elapsed", async () => {
    const app = buildApp({ ...PRESET, windowMs: 1000, max: 1 });

    await register(app).send(PAYLOAD).expect(201);
    await register(app).send(PAYLOAD).expect(429);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await register(app).send(PAYLOAD).expect(201);
  });

  it("defaults to 5 attempts per hour", () => {
    expect(RATE_LIMIT_CONFIG.pilotRegister).toEqual({
      windowMs: 60 * 60 * 1000,
      max: 5,
      message: PRESET.message,
    });
  });
});
