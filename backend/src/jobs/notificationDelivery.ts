import crypto from 'crypto';
import type { Job } from 'bullmq';
import { prisma } from '../lib/db';
import { appLogger } from '../middleware/logger';
import type { NotificationJobData } from './queue';

/**
 * Idempotent notification delivery across worker restarts.
 *
 * BullMQ re-runs a job when its worker dies after delivering but before
 * acknowledging. The guard therefore lives in Postgres, keyed by a value that
 * is identical on every run of the same job.
 */

/** Prisma's unique-constraint violation. */
export function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'P2002';
}

/**
 * Derives the key that identifies one delivery.
 *
 * Without an explicit `deliveryKey` the job's own identity is used. The creation
 * timestamp is part of it because BullMQ ids restart from 1 when Redis is
 * flushed, and a reused id must not suppress an unrelated notification.
 */
export function notificationDeliveryKey(job: Job<NotificationJobData>): string {
  const { userAddress, type, deliveryKey } = job.data;
  const identity = deliveryKey
    ? ['event', deliveryKey]
    : ['job', job.id ?? '', job.timestamp ?? ''];
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([...identity, type, userAddress]))
    .digest('hex');
}

export interface DeliveryAttempt {
  deliveryKey: string;
  channel: NotificationJobData['type'];
  jobId: string | undefined;
}

/**
 * Claims the right to send. A `FAILED` delivery can be claimed again because the
 * provider confirmed nothing was sent; `IN_PROGRESS` cannot, because the earlier
 * run may have sent it before dying.
 */
async function claimDelivery({ deliveryKey, channel, jobId }: DeliveryAttempt): Promise<boolean> {
  try {
    await prisma.notificationDelivery.create({
      data: { deliveryKey, channel, jobId: jobId ?? null },
    });
    return true;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }

  const reclaimed = await prisma.notificationDelivery.updateMany({
    where: { deliveryKey, status: 'FAILED' },
    data: { status: 'IN_PROGRESS', jobId: jobId ?? null, lastError: null },
  });
  if (reclaimed.count > 0) return true;

  const existing = await prisma.notificationDelivery.findUnique({ where: { deliveryKey } });
  const context = { deliveryKey, channel, jobId, firstAttemptAt: existing?.createdAt };
  if (existing?.status === 'SENT') {
    appLogger.info(context, 'Duplicate notification skipped: already sent');
  } else {
    appLogger.warn(
      context,
      'Notification skipped: an earlier run was interrupted and may already have sent it',
    );
  }
  return false;
}

/**
 * Runs `send` at most once per delivery key.
 *
 * External providers offer no way to ask "did this go out?", so an interrupted
 * send is not repeated. SMS is only a fallback for the in-app notification,
 * which makes a rare missed text preferable to a duplicate one.
 *
 * @returns `false` if the delivery was skipped as a duplicate.
 */
export async function deliverOnce(
  attempt: DeliveryAttempt,
  send: () => Promise<{ sent: boolean; reason?: string }>,
): Promise<boolean> {
  if (!(await claimDelivery(attempt))) return false;

  const { deliveryKey, channel, jobId } = attempt;
  const result = await send();

  // A dropped connection leaves the outcome unknown, so the claim stays held.
  const status = result.sent ? 'SENT' : result.reason === 'network_error' ? 'IN_PROGRESS' : 'FAILED';
  try {
    await prisma.notificationDelivery.update({
      where: { deliveryKey },
      data: { status, lastError: result.reason ?? null },
    });
  } catch (error) {
    // The send already happened. Failing the job now could not undo it, and the
    // held claim still blocks a duplicate.
    appLogger.error(
      { error, deliveryKey, channel, jobId, status },
      'Failed to record notification delivery outcome',
    );
  }
  return true;
}
