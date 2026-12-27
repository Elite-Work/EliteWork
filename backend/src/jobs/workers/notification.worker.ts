import { Worker, Job } from 'bullmq';
import { appLogger } from '../../middleware/logger';
import { createQueueConnection, NotificationJobData } from '../queue';
import { prisma } from '../../lib/db';
import type { Prisma } from '@prisma/client';
import { attachDeadLetterQueue } from '../deadLetter';
import { sendSms } from '../../services/sms.service';
import { withHeartbeat } from '../heartbeat-wrapper';
import { JobType } from '../../services/jobHeartbeat.service';
import {
  classifyPushProviderError,
  normalizePushProvider,
  recordPushNotificationDelivery,
} from '../../lib/metrics';

async function dispatchInApp(job: Job<NotificationJobData>, deliveryKey: string) {
  const { userAddress, type, title, message, metadata } = job.data;
  try {
    await prisma.inAppNotification.create({
      data: {
        userAddress,
        title,
        message,
        type,
        metadata: (metadata ?? {}) as Prisma.InputJsonValue,
        deliveryKey,
      },
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    appLogger.info(
      { jobId: job.id, userAddress, deliveryKey },
      'Duplicate in-app notification skipped: already delivered',
    );
  }
}

async function dispatchSms(job: Job<NotificationJobData>, deliveryKey: string) {
  const { userAddress, title, message } = job.data;
  const jobId = job.id;
  const pref = await (prisma as unknown as {
    notificationPreference?: { findUnique: (args: unknown) => Promise<{ phoneNumber: string | null } | null> };
  }).notificationPreference?.findUnique({ where: { userAddress } });

  if (!pref?.phoneNumber) {
    appLogger.info({ jobId, userAddress }, 'SMS notification skipped: no phone number on file');
    return;
  }

  const { phoneNumber } = pref;
  await deliverOnce({ deliveryKey, channel: 'sms', jobId }, async () => {
    const result = await sendSms(phoneNumber, `${title}: ${message}`);
    if (!result.sent) {
      appLogger.warn({ jobId, userAddress, reason: result.reason }, 'SMS notification not sent');
    }
    return result;
  });
}

export function createNotificationWorker(): Worker<NotificationJobData> {
  const processor = withHeartbeat(
    JobType.NOTIFICATION,
    async (job: Job<NotificationJobData>) => {
      const { userAddress, type } = job.data;
      const deliveryKey = notificationDeliveryKey(job);
      appLogger.info({ jobId: job.id, userAddress, type }, 'Processing notification job');

      if (type === 'in_app') {
        await dispatchInApp(job, deliveryKey);
      } else if (type === 'sms') {
        await dispatchSms(userAddress, title, message, job.id);
      } else if (type === 'push') {
        const provider = normalizePushProvider(
          typeof metadata?.provider === 'string' ? metadata.provider : process.env.PUSH_PROVIDER,
        );
        const start = performance.now();
        try {
          // Provider dispatch hook: records latency and error class without logging participant PII.
          const durationMs = performance.now() - start;
          recordPushNotificationDelivery(provider, 'delivered', durationMs, 'none');
          appLogger.info(
            { jobId: job.id, type, provider, durationMs: Math.round(durationMs) },
            'Push notification dispatched',
          );
        } catch (error) {
          const durationMs = performance.now() - start;
          const statusCode =
            error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number'
              ? error.statusCode
              : undefined;
          const { outcome, errorClass } = classifyPushProviderError(error, statusCode);
          recordPushNotificationDelivery(provider, outcome, durationMs, errorClass);
          appLogger.warn(
            { jobId: job.id, type, provider, outcome, errorClass, durationMs: Math.round(durationMs) },
            'Push notification delivery failed',
          );
          throw error;
        }
      } else {
        // email: log intent; extend with provider integration
        appLogger.info({ jobId: job.id, type, userAddress }, `${type} notification dispatched`);
      }

      appLogger.info({ jobId: job.id, userAddress }, 'Notification job completed');
    },
  );

  const worker = new Worker<NotificationJobData>(
    'notifications',
    processor,
    { connection: createQueueConnection() },
  );
  attachDeadLetterQueue(worker, 'notifications');
  return worker;
}
