import { NextFunction, RequestHandler, Response } from "express";
import { CooperativeRole, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/db";
import { AuthRequest } from "../services/auth.service";
import { isCooperativeAdmin, getCooperativeMembers } from "../lib/cooperativeAccess";
import { trace, SpanStatusCode } from "@opentelemetry/api";
import { getAdminAllowlistLowercase } from "../lib/accessControl";

/**
 * Express middleware to restrict an endpoint to cooperative admins.
 * Requires the `authMiddleware` to have run first to populate `req.user`.
 * Expects the `id` param to contain the cooperative ID.
 */
export const requireCooperativeAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const caller = req.user?.walletAddress?.trim();
  if (!caller) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const cooperativeId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const lowerCaller = caller.toLowerCase();

  const isAdmin = isCooperativeAdmin(cooperativeId, lowerCaller) || getAdminAllowlistLowercase().has(lowerCaller);

  if (!isAdmin) {
    try {
      const activeSpan = trace.getActiveSpan();
      if (activeSpan && typeof activeSpan.setAttributes === "function") {
        activeSpan.setAttributes({
          "coop.attempted": true,
          "coop.verdict": "denied",
          "coop.address": lowerCaller,
          "coop.id": cooperativeId,
        });
        activeSpan.setStatus({ code: SpanStatusCode.ERROR, message: "Forbidden: cooperative admin access required" });
      }
    } catch {
      // Ignore telemetry failure
    }
    res.status(403).json({ error: "Forbidden: cooperative admin access required" });
    return;
  }

  try {
    const activeSpan = trace.getActiveSpan();
    if (activeSpan && typeof activeSpan.setAttributes === "function") {
      activeSpan.setAttributes({
        "coop.action": "privileged",
        "coop.address": lowerCaller,
        "coop.verdict": "granted",
        "coop.id": cooperativeId,
      });
    }
  } catch {
    // Ignore telemetry failure
  }

  next();
};

/**
 * Guard management endpoints using persisted cooperative membership. The
 * cooperative must exist and the caller must be a stored admin, a legacy
 * cooperative admin, or a global admin. The URL id is never treated as proof
 * of membership.
 */
export function requirePersistentCooperativeAdmin(
  prisma: PrismaClient = defaultPrisma,
): RequestHandler {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const caller = req.user?.walletAddress?.trim().toLowerCase();
    if (!caller) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const cooperativeId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
    try {
      const cooperative = await prisma.cooperative.findUnique({
        where: { id: cooperativeId },
        select: {
          id: true,
          members: {
            where: { walletAddress: caller },
            select: { role: true },
          },
        },
      });
      if (!cooperative) {
        res.status(404).json({ error: "Cooperative not found" });
        return;
      }

      const isGlobalAdmin = getAdminAllowlistLowercase().has(caller);
      const persistedRole = cooperative.members[0]?.role;
      const isLegacyAdmin = persistedRole === undefined && isCooperativeAdmin(cooperativeId, caller);
      if (!isGlobalAdmin && persistedRole !== CooperativeRole.ADMIN && !isLegacyAdmin) {
        res.status(403).json({ error: "Forbidden: cooperative admin access required" });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Uses the durable cooperative roster while retaining the pilot env allowlists. */
export function requirePersistentCooperativeMember(
  prisma: PrismaClient = defaultPrisma,
): RequestHandler {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    const caller = req.user?.walletAddress?.trim().toLowerCase();
    if (!caller) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const cooperativeId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
    try {
      const membership = await prisma.cooperativeMember.findUnique({
        where: { cooperativeId_walletAddress: { cooperativeId, walletAddress: caller } },
        select: { role: true },
      });
      const legacyMember = getCooperativeMembers(cooperativeId).includes(caller);
      if (
        membership ||
        legacyMember ||
        isCooperativeAdmin(cooperativeId, caller) ||
        getAdminAllowlistLowercase().has(caller)
      ) {
        next();
        return;
      }
      res.status(403).json({ error: "Forbidden: cooperative member access required" });
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Express middleware to restrict an endpoint to cooperative members.
 * Requires the `authMiddleware` to have run first to populate `req.user`.
 * Expects the `id` param to contain the cooperative ID.
 */
export const requireCooperativeMember = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const caller = req.user?.walletAddress?.trim();
  if (!caller) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const cooperativeId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
  const lowerCaller = caller.toLowerCase();

  const members = getCooperativeMembers(cooperativeId);
  const isMember = members.includes(lowerCaller) || isCooperativeAdmin(cooperativeId, lowerCaller) || getAdminAllowlistLowercase().has(lowerCaller);

  if (!isMember) {
    res.status(403).json({ error: "Forbidden: cooperative member access required" });
    return;
  }

  next();
};
