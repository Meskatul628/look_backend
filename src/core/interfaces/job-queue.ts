export interface OtpJobPayload {
  target: string;
  code: string;
  purpose: 'SIGN_UP' | 'FORGOT_PASSWORD';
}

export interface NotificationJobPayload {
  userId: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export interface MediaProcessingJobPayload {
  postId: string;
  mediaUrls: string[];
}

export interface QueueStatsSnapshot {
  backend: 'bullmq' | 'inline';
  queuedCount: number;
  completedCount: number;
  failedCount: number;
}

export interface IJobQueue {
  enqueueOtp(payload: OtpJobPayload): Promise<void>;
  enqueueNotification(payload: NotificationJobPayload): Promise<void>;
  enqueueMediaProcessing(payload: MediaProcessingJobPayload): Promise<void>;
  getStats(): QueueStatsSnapshot;
  close(): Promise<void>;
}
