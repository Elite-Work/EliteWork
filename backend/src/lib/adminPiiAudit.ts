import crypto from "crypto";
import { PrismaClient } from "@prisma/client";
import { AppError, ErrorCode } from "../errors/errorCodes";
import { ADMIN_REASON_CODES } from "./adminReason";
import { appLogger } from "../middleware/logger";

/**
 * Administrator access to participant PII must be explicit, reasoned, and
 * durably audited (issue #811). The reason code is required before the route
 * reads or mutates participant data; an audit row is written before the data
 * is returned, and a failed audit write fails the request closed.
 */

const VALID_REASON_CODES = new Set<string>(Object.values(ADMIN_REASON_CODES));

export const ADMIN_PII_ACCESS_ACTION = "ADMIN_PII_ACCESS";

export type PiiOperation = "export" | "erase";

function firstString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const first = value.find((entry) => typeof entry === "string");
    return typeof first === "string" ? first : undefined;
  }
  return undefined;
}

/** Extract the reason code from body, query, or the X-Admin-Reason-Code header. */
export function extractAdminReasonCode(req: {
  body?: unknown;
  query?: unknown;
  headers?: Record<string, unknown>;
}): string | undefined {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const query = (req.query ?? {}) as Record<string, unknown>;
  const headerRaw = req.headers?.["x-admin-reason-code"];
  const header = Array.isArray(headerRaw) ? firstString(headerRaw) : firstString(headerRaw);
  return firstString(body.reasonCode) ?? firstString(query.reasonCode) ?? header;
}

/** Validate an admin reason code; fails closed with a safe 400 on any problem. */
export function requireAdminReasonCode(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AppError(
      ErrorCode.VALIDATION_ERROR,
      "Bad Request: a valid reasonCode is required for administrator PII access",
      400,
    );
  }
  const normalized = raw.trim().toUpperCase();
  if (!normalized || !VALID_REASON_CODES.has(normalized)) {
    throw new AppError(
      ErrorCode.VALIDATION_ERROR,
      "Bad Request: a valid reasonCode is required for administrator PII access",
      400,
    );
  }
  return normalized;
}

function hashTarget(address: string): string {
  return crypto.createHash("sha256").update(address.trim().toLowerCase()).digest("hex").slice(0, 16);
}

export interface AdminPiiAuditWriter {
  adminActionAudit: Pick<PrismaClient["adminActionAudit"], "create">;
}

export async function recordAdminPiiAccess(params: {
  prisma: AdminPiiAuditWriter;
  actorAddress: string;
  targetAddress: string;
  reasonCode: string;
  operation: PiiOperation;
}): Promise<void> {
  const { prisma, actorAddress, targetAddress, reasonCode, operation } = params;
  const normalizedTarget = targetAddress.trim().toLowerCase();
  const normalizedActor = actorAddress.trim().toLowerCase();

  try {
    await prisma.adminActionAudit.create({
      data: {
        action: ADMIN_PII_ACCESS_ACTION,
        actorAddress: normalizedActor,
        targetReference: normalizedTarget,
        note: JSON.stringify({ operation, reasonCode }),
      },
    });
  } catch (error) {
    appLogger.error(
      { err: error instanceof Error ? error.message : "unknown", operation },
      "Failed to write administrator PII access audit record",
    );
    throw new AppError(
      ErrorCode.INTERNAL_ERROR,
      "Unable to record administrator PII access audit entry",
      500,
    );
  }

  // Structured log avoids echo of the participant identifier; the durable
  // audit row carries the target reference for compliance review.
  appLogger.info(
    {
      audit: true,
      auditType: "admin-pii-access",
      actionName: `admin.pii.${operation}`,
      adminAddress: normalizedActor,
      targetHash: hashTarget(normalizedTarget),
      reasonCode,
      operation,
      timestamp: new Date().toISOString(),
    },
    `[AdminAudit] Administrator ${operation} of participant PII (reason=${reasonCode})`,
  );
}
