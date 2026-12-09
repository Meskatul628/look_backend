export interface SupportEmailParams {
  to: string;
  fromEmail: string;
  userId: string;
  ticketId: string;
  subject: string;
  message: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export interface ISupportEmailSender {
  sendSupportEmail(params: SupportEmailParams): Promise<void>;
}

export interface IOtpSender {
  sendOtp(params: {
    target: string;
    code: string;
    purpose: 'SIGN_UP' | 'FORGOT_PASSWORD';
  }): Promise<void>;
}
