import { PrismaClient } from '@prisma/client';
import { BadRequestError } from '@core/errors/app-error';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { CreateSupportTicketInput } from '../../domain/entities/support.entity';
import { ISupportRepository } from '../../domain/repositories/support.repository';

export class PrismaSupportRepository implements ISupportRepository {
  constructor(protected readonly prisma: PrismaClient) {}

  async createTicket(
    input: CreateSupportTicketInput,
  ): Promise<{ ticketId: string; status: string }> {
    const userId = input.userId.trim();
    if (!OBJECT_ID_REGEX.test(userId)) {
      throw new BadRequestError('Invalid userId');
    }

    const ticket = await this.prisma.supportTicket.create({
      data: {
        userId,
        email: input.email.trim().toLowerCase(),
        subject: input.subject.trim(),
        message: input.message.trim(),
        status: 'OPEN',
      },
    });

    return {
      ticketId: ticket.id,
      status: ticket.status,
    };
  }

  async findUserDisplayId(userId: string): Promise<string | null> {
    const trimmed = userId.trim();
    if (!OBJECT_ID_REGEX.test(trimmed)) return null;
    const user = await this.prisma.user?.findUnique({
      where: { id: trimmed },
      select: { displayId: true },
    });
    return user?.displayId ?? null;
  }
}
