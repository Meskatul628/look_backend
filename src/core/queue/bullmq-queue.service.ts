import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import {
  IJobQueue,
  MediaProcessingJobPayload,
  NotificationJobPayload,
  OtpJobPayload,
  QueueStatsSnapshot,
} from '../interfaces/job-queue';
import { IOtpSender } from '../interfaces/otp-sender';
import { IRealtimePublisher } from '../interfaces/realtime-publisher';
import { logger } from '../logger/logger';

const QUEUE_OTP = 'tuki-otp-email';
const QUEUE_NOTIFICATION = 'tuki-notifications';
const QUEUE_MEDIA = 'tuki-media';

export class InlineJobQueue implements IJobQueue {
  private queued = 0;
  private completed = 0;
  private failed = 0;

  constructor(
    private readonly otpSender: IOtpSender,
    private readonly realtimePublisher?: IRealtimePublisher,
  ) {}

  async enqueueOtp(payload: OtpJobPayload): Promise<void> {
    this.queued += 1;
    try {
      await this.otpSender.sendOtp(payload);
      this.completed += 1;
    } catch (err) {
      this.failed += 1;
      logger.error({ err, target: payload.target }, 'Inline OTP job failed');
      throw err;
    }
  }

  async enqueueNotification(payload: NotificationJobPayload): Promise<void> {
    this.queued += 1;
    try {
      this.realtimePublisher?.emitToUser(payload.userId, 'notification:new', payload);
      this.completed += 1;
    } catch (err) {
      this.failed += 1;
      logger.warn({ err, userId: payload.userId }, 'Inline notification job failed');
    }
  }

  async enqueueMediaProcessing(payload: MediaProcessingJobPayload): Promise<void> {
    this.queued += 1;
    logger.debug(
      { postId: payload.postId, count: payload.mediaUrls.length },
      'Inline media job processed',
    );
    this.completed += 1;
  }

  getStats(): QueueStatsSnapshot {
    return {
      backend: 'inline',
      queuedCount: this.queued,
      completedCount: this.completed,
      failedCount: this.failed,
    };
  }

  async close(): Promise<void> {
    // No external connections in inline mode
  }
}

export class BullMqJobQueue implements IJobQueue {
  private readonly otpQueue: Queue;
  private readonly notificationQueue: Queue;
  private readonly mediaQueue: Queue;
  private readonly workers: Worker[] = [];
  private queued = 0;
  private completed = 0;
  private failed = 0;

  constructor(connection: Redis, otpSender: IOtpSender, realtimePublisher?: IRealtimePublisher) {
    const bullConn = connection as never;
    const defaultJobOptions = {
      attempts: 3,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: 100,
      removeOnFail: 200,
    };

    this.otpQueue = new Queue(QUEUE_OTP, { connection: bullConn, defaultJobOptions });
    this.notificationQueue = new Queue(QUEUE_NOTIFICATION, {
      connection: bullConn,
      defaultJobOptions,
    });
    this.mediaQueue = new Queue(QUEUE_MEDIA, { connection: bullConn, defaultJobOptions });

    const otpWorker = new Worker<OtpJobPayload>(
      QUEUE_OTP,
      async (job) => {
        await otpSender.sendOtp(job.data);
      },
      { connection: bullConn, concurrency: 5 },
    );

    const notificationWorker = new Worker<NotificationJobPayload>(
      QUEUE_NOTIFICATION,
      async (job) => {
        realtimePublisher?.emitToUser(job.data.userId, 'notification:new', job.data);
      },
      { connection: bullConn, concurrency: 10 },
    );

    const mediaWorker = new Worker<MediaProcessingJobPayload>(
      QUEUE_MEDIA,
      async (job) => {
        logger.info(
          { postId: job.data.postId, files: job.data.mediaUrls.length },
          'BullMQ media processing completed',
        );
      },
      { connection: bullConn, concurrency: 3 },
    );

    for (const worker of [otpWorker, notificationWorker, mediaWorker]) {
      worker.on('completed', () => {
        this.completed += 1;
      });
      worker.on('failed', (job, err) => {
        this.failed += 1;
        logger.error({ queue: worker.name, jobId: job?.id, err: err.message }, 'BullMQ job failed');
      });
      this.workers.push(worker);
    }
  }

  async enqueueOtp(payload: OtpJobPayload): Promise<void> {
    this.queued += 1;
    await this.otpQueue.add('send-otp', payload);
  }

  async enqueueNotification(payload: NotificationJobPayload): Promise<void> {
    this.queued += 1;
    await this.notificationQueue.add('notify-user', payload);
  }

  async enqueueMediaProcessing(payload: MediaProcessingJobPayload): Promise<void> {
    this.queued += 1;
    await this.mediaQueue.add('process-media', payload);
  }

  getStats(): QueueStatsSnapshot {
    return {
      backend: 'bullmq',
      queuedCount: this.queued,
      completedCount: this.completed,
      failedCount: this.failed,
    };
  }

  async close(): Promise<void> {
    await Promise.all([
      ...this.workers.map((w) => w.close()),
      this.otpQueue.close(),
      this.notificationQueue.close(),
      this.mediaQueue.close(),
    ]);
  }
}
