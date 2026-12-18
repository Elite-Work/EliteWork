/**
 * Notification idempotency across worker restarts (issue #700).
 *
 * The database is an in-memory fake that enforces the unique constraints, so
 * running a job twice behaves as it does when BullMQ re-runs a job whose worker
 * died before acknowledging it.
 */

type JobLike = {
  id?: string;
  timestamp?: number;
  data: Record<string, unknown>;
};

let processJob: (job: JobLike) => Promise<unknown>;

jest.mock('bullmq', () => ({
  Queue: jest.fn().mockImplementation(() => ({ add: jest.fn() })),
  Worker: jest.fn().mockImplementation((_name: string, processor: typeof processJob) => {
    processJob = processor;
    return { on: jest.fn() };
  }),
}));
jest.mock('ioredis', () => jest.fn().mockImplementation(() => ({ on: jest.fn(), quit: jest.fn() })));
jest.mock('../middleware/logger', () => ({
  appLogger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('../jobs/heartbeat-wrapper', () => ({
  withHeartbeat: (_type: string, processor: unknown) => processor,
}));
jest.mock('../services/jobHeartbeat.service', () => ({ JobType: { NOTIFICATION: 'notification' } }));
jest.mock('../services/sms.service', () => ({ sendSms: jest.fn() }));
jest.mock('../lib/db', () => ({
  prisma: {
    inAppNotification: { create: jest.fn() },
    notificationPreference: { findUnique: jest.fn() },
    notificationDelivery: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUnique: jest.fn(),
    },
  },
}));

import { createNotificationWorker } from '../jobs/workers/notification.worker';
import { prisma } from '../lib/db';
import { appLogger } from '../middleware/logger';
import { sendSms } from '../services/sms.service';

type Row = { deliveryKey: string; status: string; lastError?: string | null };

const db = prisma as unknown as {
  inAppNotification: { create: jest.Mock };
  notificationPreference: { findUnique: jest.Mock };
  notificationDelivery: Record<'create' | 'update' | 'updateMany' | 'findUnique', jest.Mock>;
};
const send = sendSms as jest.Mock;

const uniqueViolation = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });

const job = (overrides: Partial<JobLike> = {}, data: Record<string, unknown> = {}): JobLike => ({
  id: '1',
  timestamp: 1_700_000_000_000,
  ...overrides,
  data: { userAddress: 'GUSER', type: 'sms', title: 'Trade Expired', message: 'Trade 1', ...data },
});

describe('notification delivery idempotency', () => {
  let inAppRows: Row[];
  let deliveries: Map<string, Row>;

  beforeEach(() => {
    jest.clearAllMocks();
    inAppRows = [];
    deliveries = new Map();

    db.inAppNotification.create.mockImplementation(async ({ data }: { data: Row }) => {
      if (inAppRows.some((row) => row.deliveryKey === data.deliveryKey)) throw uniqueViolation();
      inAppRows.push(data);
      return data;
    });
    db.notificationPreference.findUnique.mockResolvedValue({ phoneNumber: '+2348000000000' });
    db.notificationDelivery.create.mockImplementation(async ({ data }: { data: Row }) => {
      if (deliveries.has(data.deliveryKey)) throw uniqueViolation();
      deliveries.set(data.deliveryKey, { ...data, status: 'IN_PROGRESS' });
    });
    db.notificationDelivery.update.mockImplementation(async ({ where, data }) => {
      Object.assign(deliveries.get(where.deliveryKey)!, data);
    });
    db.notificationDelivery.updateMany.mockImplementation(async ({ where, data }) => {
      const row = deliveries.get(where.deliveryKey);
      if (row?.status !== where.status) return { count: 0 };
      Object.assign(row!, data);
      return { count: 1 };
    });
    db.notificationDelivery.findUnique.mockImplementation(
      async ({ where }) => deliveries.get(where.deliveryKey) ?? null,
    );
    send.mockResolvedValue({ sent: true });

    createNotificationWorker();
  });

  const onlyDelivery = () => [...deliveries.values()][0];

  describe('in-app', () => {
    it('inserts one row when the same job runs twice', async () => {
      await processJob(job({}, { type: 'in_app' }));
      await expect(processJob(job({}, { type: 'in_app' }))).resolves.toBeUndefined();

      expect(inAppRows).toHaveLength(1);
    });

    it('still fails the job on other database errors so BullMQ retries it', async () => {
      db.inAppNotification.create.mockRejectedValueOnce(new Error('db down'));

      await expect(processJob(job({}, { type: 'in_app' }))).rejects.toThrow('db down');
      await processJob(job({}, { type: 'in_app' }));

      expect(inAppRows).toHaveLength(1);
    });

    it('keeps identical notifications from different jobs apart', async () => {
      await processJob(job({ id: '1' }, { type: 'in_app' }));
      await processJob(job({ id: '2' }, { type: 'in_app' }));

      expect(inAppRows).toHaveLength(2);
    });

    it('does not confuse a job with an older one that had the same id', async () => {
      await processJob(job({ timestamp: 1 }, { type: 'in_app' }));
      await processJob(job({ timestamp: 2 }, { type: 'in_app' }));

      expect(inAppRows).toHaveLength(2);
    });

    it('treats jobs sharing a deliveryKey as one event per recipient', async () => {
      const event = { type: 'in_app', deliveryKey: 'trade-expired:1' };
      await processJob(job({ id: '1' }, event));
      await processJob(job({ id: '2' }, event));
      await processJob(job({ id: '3' }, { ...event, userAddress: 'GOTHER' }));

      expect(inAppRows).toHaveLength(2);
    });
  });

  describe('sms', () => {
    it('sends once when the same job runs twice', async () => {
      await processJob(job());
      await processJob(job());

      expect(send).toHaveBeenCalledTimes(1);
      expect(onlyDelivery().status).toBe('SENT');
    });

    it('does not re-send when the previous worker died mid-send, and warns', async () => {
      send.mockRejectedValueOnce(new Error('worker killed'));
      await expect(processJob(job())).rejects.toThrow('worker killed');

      await processJob(job());

      expect(send).toHaveBeenCalledTimes(1);
      expect(appLogger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'sms', jobId: '1' }),
        expect.stringContaining('may already have sent it'),
      );
    });

    it('can be sent again after the provider confirmed a failure', async () => {
      send.mockResolvedValueOnce({ sent: false, reason: 'provider_error_500' });
      await processJob(job());
      expect(onlyDelivery()).toMatchObject({ status: 'FAILED', lastError: 'provider_error_500' });

      await processJob(job());

      expect(send).toHaveBeenCalledTimes(2);
      expect(onlyDelivery()).toMatchObject({ status: 'SENT', lastError: null });
    });

    it('holds the claim when a network error leaves the outcome unknown', async () => {
      send.mockResolvedValueOnce({ sent: false, reason: 'network_error' });

      await processJob(job());
      await processJob(job());

      expect(send).toHaveBeenCalledTimes(1);
      expect(onlyDelivery()).toMatchObject({ status: 'IN_PROGRESS', lastError: 'network_error' });
    });

    it('does not send when the claim cannot be stored', async () => {
      db.notificationDelivery.create.mockRejectedValueOnce(new Error('db down'));

      await expect(processJob(job())).rejects.toThrow('db down');

      expect(send).not.toHaveBeenCalled();
    });

    it('completes the job when only recording the outcome fails', async () => {
      db.notificationDelivery.update.mockRejectedValueOnce(new Error('db down'));

      await expect(processJob(job())).resolves.toBeUndefined();
      await processJob(job());

      expect(send).toHaveBeenCalledTimes(1);
    });

    it('claims nothing when the user has no phone number', async () => {
      db.notificationPreference.findUnique.mockResolvedValue({ phoneNumber: null });

      await processJob(job());

      expect(deliveries.size).toBe(0);
      expect(send).not.toHaveBeenCalled();
    });
  });
});
