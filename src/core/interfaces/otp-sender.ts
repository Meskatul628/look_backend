export interface IOtpSender {
  sendOtp(params: {
    target: string;
    code: string;
    purpose: 'SIGN_UP' | 'FORGOT_PASSWORD';
  }): Promise<void>;
}
