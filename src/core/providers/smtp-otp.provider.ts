import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../config/env';
import { AppError } from '../errors/app-error';
import { IOtpSender, ISupportEmailSender, SupportEmailParams } from '../interfaces/otp-sender';
import { logger } from '../logger/logger';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export class SmtpOtpProvider implements IOtpSender, ISupportEmailSender {
  private readonly transporter: Transporter;

  constructor() {
    if (!env.EMAIL_USER || !env.EMAIL_PASS) {
      throw new AppError('EMAIL_USER and EMAIL_PASS are required when OTP_PROVIDER=smtp', 500);
    }

    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_PORT === 465,
      auth: {
        user: env.EMAIL_USER,
        pass: env.EMAIL_PASS,
      },
    });
  }

  async verifyConnection(): Promise<boolean> {
    try {
      await this.transporter.verify();
      return true;
    } catch (err) {
      logger.warn({ err }, 'SMTP transporter verification failed');
      return false;
    }
  }

  async sendOtp(params: {
    target: string;
    code: string;
    purpose: 'SIGN_UP' | 'FORGOT_PASSWORD';
  }): Promise<void> {
    const subject =
      params.purpose === 'SIGN_UP'
        ? 'Look - Verify Your Account OTP'
        : 'Look - Password Reset OTP';

    const title = params.purpose === 'SIGN_UP' ? 'Verify your account' : 'Reset your password';

    await this.transporter.sendMail({
      from: `"Look App" <${env.EMAIL_USER}>`,
      to: params.target,
      subject,
      text: `Your Look verification code is: ${params.code}. It expires in 5 minutes.`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #eceef4;border-radius:14px;">
          <h2 style="margin:0 0 8px;color:#FF1F6D;">${title}</h2>
          <p style="color:#4a4a5a;font-size:14px;line-height:1.5;">
            Use the 4-digit verification code below to continue. This code expires in <strong>5 minutes</strong>.
          </p>
          <div style="margin:20px 0;padding:16px;background:#f8f9fb;border-radius:10px;text-align:center;font-size:28px;font-weight:800;letter-spacing:8px;color:#1e1e2d;">
            ${params.code}
          </div>
          <p style="color:#7a798c;font-size:12px;">If you did not request this code, you can safely ignore this email.</p>
        </div>
      `,
    });

    logger.info(
      { target: params.target, purpose: params.purpose },
      'OTP email sent via SmtpOtpProvider',
    );
  }

  async sendSupportEmail(params: SupportEmailParams): Promise<void> {
    const safeEmail = escapeHtml(params.fromEmail);
    const safeUserId = escapeHtml(params.userId);
    const safeSubject = escapeHtml(params.subject);
    const safeMessage = escapeHtml(params.message).replace(/\n/g, '<br/>');
    const attachments = (params.attachments ?? []).map((a, i) => ({
      filename: a.filename,
      content: a.content,
      contentType: a.contentType,
      cid: `support-image-${i}`,
    }));
    const imagesHtml = attachments.length
      ? `<p style="margin:16px 0 8px;color:#4a4a5a;font-size:13px;"><strong>Attached Images (${attachments.length}):</strong></p>
          ${attachments
            .map(
              (a) =>
                `<img src="cid:${a.cid}" alt="${escapeHtml(a.filename)}" style="max-width:100%;border-radius:10px;margin:6px 0;display:block;"/>`,
            )
            .join('')}`
      : '';

    await this.transporter.sendMail({
      from: `"Look App Support" <${env.EMAIL_USER}>`,
      to: params.to,
      replyTo: params.fromEmail,
      subject: `[Look Support] ${params.subject}`,
      text: [
        `From: ${params.fromEmail}`,
        `User ID: ${params.userId}`,
        `Subject: ${params.subject}`,
        '',
        params.message,
      ].join('\n'),
      html: `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #eceef4;border-radius:14px;">
          <h2 style="margin:0 0 12px;color:#FF1F6D;">Customer Service Message</h2>
          <p style="margin:4px 0;color:#4a4a5a;font-size:13px;"><strong>From:</strong> ${safeEmail}</p>
          <p style="margin:4px 0;color:#4a4a5a;font-size:13px;"><strong>User ID:</strong> ${safeUserId}</p>
          <p style="margin:4px 0 16px;color:#4a4a5a;font-size:13px;"><strong>Subject:</strong> ${safeSubject}</p>
          <div style="padding:16px;background:#f8f9fb;border-radius:10px;color:#1e1e2d;font-size:14px;line-height:1.6;">
            ${safeMessage}
          </div>
          ${imagesHtml}
        </div>
      `,
      attachments,
    });

    logger.info(
      { ticketId: params.ticketId, to: params.to, fromEmail: params.fromEmail },
      'Support email sent via SmtpOtpProvider',
    );
  }
}
