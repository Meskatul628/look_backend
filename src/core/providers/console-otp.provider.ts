import { IOtpSender, ISupportEmailSender, SupportEmailParams } from '../interfaces/otp-sender';
import { logger } from '../logger/logger';

export class ConsoleOtpProvider implements IOtpSender, ISupportEmailSender {
  async sendOtp(params: {
    target: string;
    code: string;
    purpose: 'SIGN_UP' | 'FORGOT_PASSWORD';
  }): Promise<void> {
    logger.info(
      { target: params.target, purpose: params.purpose, devOtpCode: params.code },
      'OTP dispatched via ConsoleOtpProvider',
    );
  }

  async sendSupportEmail(params: SupportEmailParams): Promise<void> {
    logger.info(
      {
        ticketId: params.ticketId,
        to: params.to,
        fromEmail: params.fromEmail,
        subject: params.subject,
        attachmentCount: params.attachments?.length ?? 0,
      },
      'Support email dispatched via ConsoleOtpProvider',
    );
  }
}
