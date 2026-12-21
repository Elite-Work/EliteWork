import { z } from "zod";

export const pilotRegisterSchema = z.object({
  name: z.string().trim().min(1, "Cooperative name is required").max(100),
  adminWallet: z.string().trim().regex(/^G[A-Z2-7]{55}$/i, "Valid Stellar wallet address is required"),
  contactEmail: z.string().email("Valid contact email is required"),
  region: z.string().trim().min(1, "Region is required").max(100),
  description: z.string().trim().max(2000).optional(),
  estimatedMembers: z.number().int().positive().max(10000000).optional(),
});

export type PilotRegisterInput = z.infer<typeof pilotRegisterSchema>;

export const cooperativeIdParamsSchema = z.object({
  id: z.string().trim().min(1).max(100),
});

export const cooperativeMemberParamsSchema = cooperativeIdParamsSchema.extend({
  walletAddress: z.string().trim().regex(/^G[A-Z2-7]{55}$/i, "Valid Stellar wallet address is required"),
});

export const cooperativeInvitationActionParamsSchema = cooperativeIdParamsSchema.extend({
  invitationId: z.coerce.number().int().positive(),
});

export const cooperativeInvitationSchema = z.object({
  walletAddress: z.string().trim().regex(/^G[A-Z2-7]{55}$/i, "Valid Stellar wallet address is required"),
  role: z.enum(["MEMBER", "ADMIN"]),
});

export const cooperativeRoleSchema = z.object({
  role: z.enum(["MEMBER", "ADMIN"]),
});
