import { PrismaClient, TradeStatus } from "@prisma/client";
import { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { prisma as defaultPrisma } from "../lib/db";
import { authMiddleware } from "../middleware/auth.middleware";
import { AuthRequest } from "../services/auth.service";
import { TradeService } from "../services/trade.service";
import { getCooperativeMembers } from "../lib/cooperativeAccess";
import { validateRequest } from "../middleware/validateRequest";
import { listTradesQuerySchema } from "../schemas/trade.schemas";
import {
  cooperativeIdParamsSchema,
  cooperativeInvitationActionParamsSchema,
  cooperativeInvitationSchema,
  cooperativeMemberParamsSchema,
  cooperativeRoleSchema,
  pilotRegisterSchema,
} from "../schemas/cooperative.schemas";
import { CooperativeService } from "../services/cooperative.service";
import {
  requirePersistentCooperativeAdmin,
  requirePersistentCooperativeMember,
} from "../middleware/cooperative.middleware";
import { RATE_LIMIT_CONFIG } from "../config/rateLimit";
import { createPublicIpRateLimiter } from "../lib/rateLimit";

// Registration is public, so it is limited per client IP. One shared instance:
// the router is mounted under several prefixes and they must share a quota.
const defaultPilotRegisterLimiter = createPublicIpRateLimiter(RATE_LIMIT_CONFIG.pilotRegister);

/**
 * Cooperative pilot routes (issues #43/#44/#494).
 *
 * Phase 4 adds a pilot-program registration endpoint: POST /api/cooperatives/pilot-register.
 * Cooperative-admins may VIEW (never mutate) every trade touching a member
 * wallet of their cooperative. Global admins (ADMIN_STELLAR_PUBKEYS) may view
 * any cooperative. Durable membership is authoritative, with the pilot env
 * allowlists retained as a compatibility fallback.
 */
export function createCooperativeRouter(
  prisma: PrismaClient = defaultPrisma,
  pilotRegisterLimiter: RequestHandler = defaultPilotRegisterLimiter,
) {
  const router = Router();
  const tradeService = new TradeService(prisma);
  const service = new CooperativeService(prisma);
  const requirePersistentAdmin = requirePersistentCooperativeAdmin(prisma);
  const requirePersistentMember = requirePersistentCooperativeMember(prisma);

  // Pilot program registration (#494)
  router.post(
    "/pilot-register",
    pilotRegisterLimiter,
    validateRequest({ body: pilotRegisterSchema }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const record = await service.registerPilotCooperative(req.body);
        res.status(201).json(record);
      } catch (error) {
        return next(error);
      }
    },
  );

  // Full-path alias
  router.post(
    "/api/cooperatives/pilot-register",
    pilotRegisterLimiter,
    validateRequest({ body: pilotRegisterSchema }),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const record = await service.registerPilotCooperative(req.body);
        res.status(201).json(record);
      } catch (error) {
        return next(error);
      }
    },
  );

  // Persisted cooperative management (#779). All management lookups use the
  // authenticated wallet and server-side cooperative membership.
  router.get("/mine", authMiddleware, async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const cooperatives = await service.listManagedCooperatives(req.user!.walletAddress);
      res.status(200).json({ items: cooperatives });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    "/invitations/mine",
    authMiddleware,
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      try {
        const items = await service.listMyInvitations(req.user!.walletAddress);
        res.status(200).json({ items });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/management",
    authMiddleware,
    validateRequest({ params: cooperativeIdParamsSchema }),
    requirePersistentAdmin,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        res.status(200).json(await service.getManagement(id));
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/invitations",
    authMiddleware,
    validateRequest({ params: cooperativeIdParamsSchema, body: cooperativeInvitationSchema }),
    requirePersistentAdmin,
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      try {
        const id = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const invitation = await service.inviteMember(id, req.user!.walletAddress, req.body.walletAddress, req.body.role);
        res.status(201).json(invitation);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/invitations/:invitationId/accept",
    authMiddleware,
    validateRequest({ params: cooperativeInvitationActionParamsSchema }),
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      try {
        const cooperativeId = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const invitationId = Number(
          Array.isArray(req.params.invitationId) ? req.params.invitationId[0] : req.params.invitationId,
        );
        const invitation = await service.acceptInvitation(
          cooperativeId,
          invitationId,
          req.user!.walletAddress,
        );
        res.status(200).json(invitation);
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/:id/members/:walletAddress",
    authMiddleware,
    validateRequest({ params: cooperativeMemberParamsSchema, body: cooperativeRoleSchema }),
    requirePersistentAdmin,
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      try {
        const id = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id);
        const walletAddress = String(
          Array.isArray(req.params.walletAddress) ? req.params.walletAddress[0] : req.params.walletAddress,
        );
        const member = await service.changeMemberRole(
          id,
          walletAddress,
          req.body.role,
          req.user!.walletAddress,
        );
        res.status(200).json(member);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:id/trades",
    authMiddleware,
    requirePersistentMember,
    validateRequest({ query: listTradesQuerySchema }),
    async (req: AuthRequest, res: Response, next: NextFunction) => {
      try {
        const cooperativeId = String(
          Array.isArray(req.params.id) ? req.params.id[0] : req.params.id,
        );

        const { status, page = 1, limit = 20, sort } = req.query as {
          status?: TradeStatus;
          page?: number;
          limit?: number;
          sort?: string;
        };
        const persistedMembers = await prisma.cooperativeMember.findMany({
          where: { cooperativeId },
          select: { walletAddress: true },
        });
        const members = [...new Set([
          ...getCooperativeMembers(cooperativeId),
          ...persistedMembers.map((member) => member.walletAddress.toLowerCase()),
        ])];
        const result = await tradeService.listCooperativeTrades(
          members,
          { status, page, limit, sort },
        );

        res.status(200).json({ cooperativeId: cooperativeId.toLowerCase(), ...result });
      } catch (error) {
        return next(error);
      }
    },
  );

  return router;
}

export const cooperativeRoutes = createCooperativeRouter();
