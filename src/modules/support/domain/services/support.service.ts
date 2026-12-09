import { env } from '@core/config/env';
import { ISupportEmailSender } from '@core/interfaces/otp-sender';
import { CreateSupportTicketInput } from '../entities/support.entity';
import {
  DEFAULT_PRIVACY_CONTENT,
  DEFAULT_TERMS_CONTENT,
  LegalConfigEntity,
} from '../legal-defaults';
import { ISupportRepository } from '../repositories/support.repository';

export class SupportService {
  constructor(
    private readonly supportRepo: ISupportRepository,
    private readonly emailSender?: ISupportEmailSender,
    private readonly supportEmail: string = env.SUPPORT_EMAIL,
  ) {}

  async createTicket(input: CreateSupportTicketInput) {
    const [ticket, displayId] = await Promise.all([
      this.supportRepo.createTicket(input),
      this.supportRepo.findUserDisplayId?.(input.userId).catch(() => null) ??
        Promise.resolve(null),
    ]);
    if (this.emailSender) {
      await this.emailSender.sendSupportEmail({
        to: this.supportEmail,
        fromEmail: input.email.trim().toLowerCase(),
        userId: displayId ?? input.userId.trim(),
        ticketId: ticket.ticketId,
        subject: input.subject.trim(),
        message: input.message.trim(),
        attachments: input.images?.map((image, i) => ({
          filename: image.originalName || `attachment-${i + 1}.jpg`,
          content: image.buffer,
          contentType: image.mimeType,
        })),
      });
    }
    return ticket;
  }

  async getLegalConfig(): Promise<LegalConfigEntity> {
    if (this.supportRepo.getLegalConfig) {
      return this.supportRepo.getLegalConfig();
    }
    return {
      termsContent: DEFAULT_TERMS_CONTENT,
      privacyContent: DEFAULT_PRIVACY_CONTENT,
      updatedAt: new Date().toISOString(),
    };
  }
}
