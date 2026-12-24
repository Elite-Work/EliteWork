import express, { Request, Response, NextFunction } from "express";
import request from "supertest";
import jwt from "jsonwebtoken";
import { Keypair } from "@stellar/stellar-sdk";

jest.mock("express-rate-limit", () =>
  jest.fn(() => (_req: Request, _res: Response, next: NextFunction) => next()),
);

const redisStore = new Map<string, string>();
const redisMock = {
  set: jest.fn((key: string, value: string) => {
    redisStore.set(key, value);
    return Promise.resolve("OK");
  }),
  get: jest.fn((key: string) => Promise.resolve(redisStore.get(key) ?? null)),
  del: jest.fn((key: string) => {
    redisStore.delete(key);
    return Promise.resolve(1);
  }),
  exists: jest.fn((key: string) => Promise.resolve(redisStore.has(key) ? 1 : 0)),
  incr: jest.fn(async () => 0),
};

jest.mock("../lib/redis", () => ({ redis: redisMock }));
jest.mock("../services/user.service", () => ({
  findOrCreateUser: jest.fn().mockResolvedValue({ address: "mock-address" }),
}));

const { authRoutes } = require("../routes/auth.routes");
const { parseAuthChallenge, AuthService } = require("../services/auth.service");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/auth", authRoutes);
  return app;
}

function sign(keypair: Keypair, challenge: string): string {
  return Buffer.from(keypair.sign(Buffer.from(challenge, "utf8"))).toString("base64url");
}

beforeEach(() => {
  redisStore.clear();
  jest.clearAllMocks();
  process.env.JWT_SECRET = "a-very-long-test-secret-at-least-32-chars!";
  process.env.JWT_ISSUER = "amana";
  process.env.JWT_AUDIENCE = "amana-api";
  process.env.STELLAR_NETWORK = "testnet";
});

afterEach(() => {
  delete process.env.STELLAR_NETWORK;
});

describe("wallet authentication challenge binding (#812)", () => {
  it("returns a challenge bound to a fresh nonce and the active network", async () => {
    const app = buildApp();
    const wallet = Keypair.random().publicKey();

    const first = await request(app).post("/auth/challenge").send({ walletAddress: wallet }).expect(200);
    const second = await request(app).post("/auth/challenge").send({ walletAddress: wallet }).expect(200);

    expect(first.body.network).toBe("testnet");
    expect(typeof first.body.nonce).toBe("string");
    expect(first.body.nonce.length).toBeGreaterThanOrEqual(16);
    expect(first.body.nonce).not.toBe(second.body.nonce);
    expect(parseAuthChallenge(first.body.challenge)).toEqual({
      walletAddress: wallet.toLowerCase(),
      network: "testnet",
      nonce: first.body.nonce,
    });
  });

  it("accepts a correctly signed challenge with the matching nonce and network", async () => {
    const app = buildApp();
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();

    const challengeRes = await request(app)
      .post("/auth/challenge")
      .send({ walletAddress: wallet })
      .expect(200);

    const verifyRes = await request(app)
      .post("/auth/verify")
      .send({
        walletAddress: wallet,
        signedChallenge: sign(keypair, challengeRes.body.challenge),
        nonce: challengeRes.body.nonce,
        network: challengeRes.body.network,
      })
      .expect(200);

    expect(typeof verifyRes.body.token).toBe("string");
  });

  it("rejects a wrong nonce and consumes the challenge so it cannot be retried", async () => {
    const app = buildApp();
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();

    const challengeRes = await request(app)
      .post("/auth/challenge")
      .send({ walletAddress: wallet })
      .expect(200);
    const signedChallenge = sign(keypair, challengeRes.body.challenge);

    await request(app)
      .post("/auth/verify")
      .send({ walletAddress: wallet, signedChallenge, nonce: "wrong-nonce-value" })
      .expect(401);

    await request(app)
      .post("/auth/verify")
      .send({
        walletAddress: wallet,
        signedChallenge,
        nonce: challengeRes.body.nonce,
        network: challengeRes.body.network,
      })
      .expect(401);
  });

  it("rejects a challenge generated for another network", async () => {
    const app = buildApp();
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();

    const challengeRes = await request(app)
      .post("/auth/challenge")
      .send({ walletAddress: wallet })
      .expect(200);

    process.env.STELLAR_NETWORK = "mainnet";

    await request(app)
      .post("/auth/verify")
      .send({
        walletAddress: wallet,
        signedChallenge: sign(keypair, challengeRes.body.challenge),
        nonce: challengeRes.body.nonce,
        network: "mainnet",
      })
      .expect(401);
  });

  it("rejects a declared network that does not match the stored challenge", async () => {
    const app = buildApp();
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();

    const challengeRes = await request(app)
      .post("/auth/challenge")
      .send({ walletAddress: wallet })
      .expect(200);

    await request(app)
      .post("/auth/verify")
      .send({
        walletAddress: wallet,
        signedChallenge: sign(keypair, challengeRes.body.challenge),
        nonce: challengeRes.body.nonce,
        network: "mainnet",
      })
      .expect(401);
  });

  it("rejects nonce replay after a successful verification", async () => {
    const app = buildApp();
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();

    const challengeRes = await request(app)
      .post("/auth/challenge")
      .send({ walletAddress: wallet })
      .expect(200);
    const signedChallenge = sign(keypair, challengeRes.body.challenge);
    const payload = {
      walletAddress: wallet,
      signedChallenge,
      nonce: challengeRes.body.nonce,
      network: challengeRes.body.network,
    };

    await request(app).post("/auth/verify").send(payload).expect(200);
    await request(app).post("/auth/verify").send(payload).expect(401);
  });

  it("fails closed on an unbound legacy challenge value in Redis", async () => {
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();
    redisMock.get.mockResolvedValueOnce("plain-unbound-challenge");

    await expect(
      AuthService.verifySignatureAndIssueJWT(wallet, sign(keypair, "plain-unbound-challenge")),
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("issues tokens whose wallet matches the signed challenge", async () => {
    const app = buildApp();
    const keypair = Keypair.random();
    const wallet = keypair.publicKey();

    const challengeRes = await request(app)
      .post("/auth/challenge")
      .send({ walletAddress: wallet })
      .expect(200);
    const verifyRes = await request(app)
      .post("/auth/verify")
      .send({
        walletAddress: wallet,
        signedChallenge: sign(keypair, challengeRes.body.challenge),
      })
      .expect(200);

    const decoded = jwt.decode(verifyRes.body.token) as jwt.JwtPayload;
    expect(decoded.walletAddress).toBe(wallet.toLowerCase());
  });
});
