import { env } from '@core/config/env';
import { ISupportEmailSender } from '@core/interfaces/otp-sender';
import { CreateSupportTicketInput } from '../entities/support.entity';
import { ISupportRepository } from '../repositories/support.repository';

export class SupportService {
  constructor(
    private readonly supportRepo: ISupportRepository,
    private readonly emailSender?: ISupportEmailSender,
    private readonly supportEmail: string = env.SUPPORT_EMAIL,
  ) {}

  async createTicket(input: CreateSupportTicketInput) {
    const ticket = await this.supportRepo.createTicket(input);
    if (this.emailSender) {
      await this.emailSender.sendSupportEmail({
        to: this.supportEmail,
        fromEmail: input.email.trim().toLowerCase(),
        userId: input.userId.trim(),
        ticketId: ticket.ticketId,
        subject: input.subject.trim(),
        message: input.message.trim(),
      });
    }
    return ticket;
  }
}
