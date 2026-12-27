import { NextFunction, Request, RequestHandler, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { appLogger } from "./logger";
import { AuthRequest } from "../services/auth.service";

type AuditWriter = Pick<PrismaClient, "adminActionAudit">;

const ADMIN_ROUTE = /^\/(?:api\/)?admin(?:\/|$)/i;
const TREASURY_ROUTE = /^\/(?:api\/)?treasury\/withdraw(?:\/|$)/i;

function isAdminMutation(req: Request): boolean {
  const path = req.path;
  return (
    ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase()) &&
    (ADMIN_ROUTE.test(path) || TREASURY_ROUTE.test(path))
  );
}

function routeReference(req: Request): string {
  const routePath = req.route?.path;
  const path = routePath ? `${req.baseUrl}${routePath}` : req.path;
  return path.slice(0, 255);
}

export function createAdminAuditOutcomeMiddleware(
  auditDb: AuditWriter = defaultPrisma,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!isAdminMutation(req)) {
      next();
      return;
    }

    res.once("finish", () => {
      const adminRequest = req as AuthRequest;
      const actorAddress = adminRequest.user?.isAdmin
        ? adminRequest.user.walletAddress?.trim()
        : undefined;
      if (res.statusCode < 400 || !actorAddress) return;

      const targetReference = routeReference(req);
      const actionSuffix = `${req.method}_${targetReference}`
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");

      void auditDb.adminActionAudit
        .create({
          data: {
            action: `FAILED_${actionSuffix}`.slice(0, 64),
            actorAddress,
            targetReference,
            note: `HTTP ${res.statusCode}`,
          },
        })
        .catch((error: unknown) => {
          appLogger.error(
            { error, actorAddress, targetReference, statusCode: res.statusCode },
            "Failed to persist admin action failure audit entry",
          );
        });
    });

    next();
  };
}

export const adminAuditOutcomeMiddleware = createAdminAuditOutcomeMiddleware();
