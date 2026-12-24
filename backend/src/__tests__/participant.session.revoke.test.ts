import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import * as StellarSdk from "@stellar/stellar-sdk";
import { AppError, ErrorCode } from "../errors/errorCodes";

jest.mock("../services/auth.service", () => ({
  AuthService: {
    validateToken: jest.fn(async (token: string) => require("jsonwebtoken").decode(token)),
    isTokenRevoked: jest.fn().mockResolvedValue(false),
    revokeAllSessions: jest.fn(),
  },
}));

import { authRoutes } from "../routes/auth.routes";
import { AuthService } from "../services/auth.service";

const app = express();
app.use(express.json());
app.use("/auth", authRoutes);

describe("participant session revocation after credential compromise (#820)", () => {
  const wallet = StellarSdk.Keypair.random().publicKey();

  function tokenFor(address: string, jti: string): string {
    return jwt.sign(
      {
        walletAddress: address,
        sub: address.toLowerCase(),
        jti,
        iss: process.env.JWT_ISSUER,
        aud: process.env.JWT_AUDIENCE,
        nbf: Math.floor(Date.now() / 1000) - 1,
      },
      process.env.JWT_SECRET!,
      { algorithm: "HS256" },
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    (AuthService.isTokenRevoked as jest.Mock).mockResolvedValue(false);
  });

  it("requires authentication", async () => {
    const res = await request(app).post("/auth/sessions/revoke-all");
    expect(res.status).toBe(401);
    expect(AuthService.revokeAllSessions).not.toHaveBeenCalled();
  });

  it("revokes all sessions for the authenticated participant only", async () => {
    (AuthService.revokeAllSessions as jest.Mock).mockResolvedValue(3);
    const token = tokenFor(wallet, "compromised-jti");

    const res = await request(app)
      .post("/auth/sessions/revoke-all")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      message: "All sessions revoked successfully",
      tokenVersion: 3,
    });
    expect(AuthService.revokeAllSessions).toHaveBeenCalledWith(wallet);
  });

  it("returns 503 and leaks no internal details when revocation storage fails", async () => {
    (AuthService.revokeAllSessions as jest.Mock).mockRejectedValue(
      new Error("redis connection string postgres://secret"),
    );
    const token = tokenFor(wallet, "failure-jti");

    const res = await request(app)
      .post("/auth/sessions/revoke-all")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(503);
    expect(res.body).toEqual({ error: "Session revocation failed" });
    expect(JSON.stringify(res.body)).not.toContain("redis");
  });

  it("preserves validation status for an invalid caller identity", async () => {
    (AuthService.revokeAllSessions as jest.Mock).mockRejectedValue(
      new AppError(ErrorCode.VALIDATION_ERROR, "Invalid Stellar public key", 400),
    );
    const token = tokenFor(wallet, "invalid-jti");

    const res = await request(app)
      .post("/auth/sessions/revoke-all")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(400);
  });
});
