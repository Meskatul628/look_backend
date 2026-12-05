import { IJobQueue } from '../interfaces/job-queue';
import { IOtpSender } from '../interfaces/otp-sender';

/**
 * Decorator that offloads OTP delivery onto an IJobQueue (BullMQ or inline).
 */
export class QueuedOtpSender implements IOtpSender {
  constructor(private readonly jobQueue: IJobQueue) {}

  async sendOtp(params: {
    target: string;
    code: string;
    purpose: 'SIGN_UP' | 'FORGOT_PASSWORD';
  }): Promise<void> {
    await this.jobQueue.enqueueOtp(params);
  }
}
