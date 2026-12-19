import { Response, Router } from "express";
import { authMiddleware } from "../middleware/auth.middleware";
import { adminMiddleware } from "../middleware/admin.middleware";
import { AuthRequest } from "../services/auth.service";
import { eraseUserData, exportUserData } from "../services/privacy.service";
import { prisma as defaultPrisma } from "../lib/db";
import {
  AdminPiiAuditWriter,
  extractAdminReasonCode,
  recordAdminPiiAccess,
  requireAdminReasonCode,
} from "../lib/adminPiiAudit";

function caller(req: AuthRequest): string | undefined {
  return req.user?.walletAddress;
}

export function createPrivacyRouter(auditPrisma: AdminPiiAuditWriter = defaultPrisma) {
  const router = Router();

  router.get("/users/me/export", authMiddleware, async (req: AuthRequest, res: Response, next) => {
    try {
      const address = caller(req);
      if (!address) return res.status(401).json({ error: "Unauthorized" });
      res.json(await exportUserData(address));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/users/me", authMiddleware, async (req: AuthRequest, res: Response, next) => {
    try {
      const address = caller(req);
      if (!address) return res.status(401).json({ error: "Unauthorized" });
      res.json(await eraseUserData(address));
    } catch (error) {
      next(error);
    }
  });

  router.get("/admin/privacy/users/:walletAddress/export", authMiddleware, adminMiddleware, async (req, res, next) => {
    try {
      const actor = caller(req);
      if (!actor) return res.status(401).json({ error: "Unauthorized" });
      const reasonCode = requireAdminReasonCode(extractAdminReasonCode(req));
      const target = req.params.walletAddress as string;
      await recordAdminPiiAccess({
        prisma: auditPrisma,
        actorAddress: actor,
        targetAddress: target,
        reasonCode,
        operation: "export",
      });
      res.json(await exportUserData(target));
    } catch (error) {
      next(error);
    }
  });

  router.delete("/admin/privacy/users/:walletAddress", authMiddleware, adminMiddleware, async (req, res, next) => {
    try {
      const actor = caller(req);
      if (!actor) return res.status(401).json({ error: "Unauthorized" });
      const reasonCode = requireAdminReasonCode(extractAdminReasonCode(req));
      const target = req.params.walletAddress as string;
      await recordAdminPiiAccess({
        prisma: auditPrisma,
        actorAddress: actor,
        targetAddress: target,
        reasonCode,
        operation: "erase",
      });
      res.json(await eraseUserData(target));
    } catch (error) {
      next(error);
    }
  });

  return router;
}