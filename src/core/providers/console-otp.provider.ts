import { IOtpSender } from '../interfaces/otp-sender';
import { logger } from '../logger/logger';

export class ConsoleOtpProvider implements IOtpSender {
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
}
