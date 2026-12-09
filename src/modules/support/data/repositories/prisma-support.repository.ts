import { PrismaClient } from '@prisma/client';
import { BadRequestError } from '@core/errors/app-error';
import { IStorageProvider } from '@core/interfaces/storage-provider';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { CreateSupportTicketInput } from '../../domain/entities/support.entity';
import {
  DEFAULT_PRIVACY_CONTENT,
  DEFAULT_TERMS_CONTENT,
  LegalConfigEntity,
} from '../../domain/legal-defaults';
import { ISupportRepository } from '../../domain/repositories/support.repository';

export class PrismaSupportRepository implements ISupportRepository {
  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly storage?: IStorageProvider,
  ) {}

  async createTicket(
    input: CreateSupportTicketInput,
  ): Promise<{ ticketId: string; status: string; imageUrls: string[] }> {
    const userId = input.userId.trim();
    if (!OBJECT_ID_REGEX.test(userId)) {
      throw new BadRequestError('Invalid userId');
    }

    const imageUrls: string[] = [];
    if (this.storage && input.images?.length) {
      for (const image of input.images) {
        const stored = await this.storage.saveFile({
          buffer: image.buffer,
          originalName: image.originalName,
          mimeType: image.mimeType,
          folder: 'support',
        });
        imageUrls.push(stored.url);
      }
    }

    const ticket = await this.prisma.supportTicket.create({
      data: {
        userId,
        email: input.email.trim().toLowerCase(),
        subject: input.subject.trim(),
        message: input.message.trim(),
        imageUrls,
        status: 'OPEN',
      },
    });

    return {
      ticketId: ticket.id,
      status: ticket.status,
      imageUrls,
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

  async getLegalConfig(): Promise<LegalConfigEntity> {
    const record = await this.prisma.appLegalConfig?.findUnique({
      where: { key: 'GLOBAL' },
    });
    if (!record) {
      return {
        termsContent: DEFAULT_TERMS_CONTENT,
        privacyContent: DEFAULT_PRIVACY_CONTENT,
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      termsContent: record.termsContent,
      privacyContent: record.privacyContent,
      updatedAt: record.updatedAt.toISOString(),
    };
  }
}
