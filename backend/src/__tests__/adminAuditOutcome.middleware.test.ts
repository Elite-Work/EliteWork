import express from "express";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { AuthRequest } from "../services/auth.service";
import { createAdminAuditOutcomeMiddleware } from "../middleware/adminAuditOutcome.middleware";

describe("admin audit outcome middleware", () => {
  const create = jest.fn().mockResolvedValue({});
  const auditDb = {
    adminActionAudit: { create },
  } as unknown as Pick<PrismaClient, "adminActionAudit">;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function makeApp(status: number) {
    const app = express();
    app.use(createAdminAuditOutcomeMiddleware(auditDb));
    app.post("/api/admin/streams/:id/suspend", (req, res) => {
      (req as AuthRequest).user = {
        sub: "admin-subject",
        walletAddress: "GADMIN",
        jti: "admin-token",
        tv: 0,
        isAdmin: true,
      };
      res.status(status).json({ error: "request result" });
    });
    return app;
  }

  it("persists a failed mutation as a failure audit entry", async () => {
    await request(makeApp(409)).post("/api/admin/streams/42/suspend");

    expect(create).toHaveBeenCalledWith({
      data: {
        action: "FAILED_POST_API_ADMIN_STREAMS_ID_SUSPEND",
        actorAddress: "GADMIN",
        targetReference: "/api/admin/streams/:id/suspend",
        note: "HTTP 409",
      },
    });
  });

  it("does not add duplicate entries for successful operations", async () => {
    await request(makeApp(200)).post("/api/admin/streams/42/suspend");

    expect(create).not.toHaveBeenCalled();
  });
});
