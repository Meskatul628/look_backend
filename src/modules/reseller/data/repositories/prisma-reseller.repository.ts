import { PrismaClient } from '@prisma/client';
import { BadRequestError, ConflictError, NotFoundError } from '@core/errors/app-error';
import { IStorageProvider } from '@core/interfaces/storage-provider';
import { parseAdultDob } from '@core/utils/date';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import {
  ResellerApplicationEntity,
  ResellerApplicationInput,
  UploadedDocumentFile,
} from '../../domain/entities/reseller.entity';
import { IResellerRepository } from '../../domain/repositories/reseller.repository';

export class PrismaResellerRepository implements IResellerRepository {
  constructor(
    protected readonly prisma: PrismaClient,
    protected readonly storage: IStorageProvider,
  ) {}

  private assertObjectId(id: string, label: string): string {
    const trimmed = id.trim();
    if (!OBJECT_ID_REGEX.test(trimmed)) {
      throw new BadRequestError(`Invalid ${label}`);
    }
    return trimmed;
  }

  private async resolveDocumentUrl(
    file: UploadedDocumentFile | undefined,
    fallbackUrl: string | undefined,
    label: string,
  ): Promise<string> {
    if (file) {
      const stored = await this.storage.saveFile({
        buffer: file.buffer,
        originalName: file.originalName,
        mimeType: file.mimeType,
        folder: 'reseller',
      });
      return stored.url;
    }
    const cleanFallback = fallbackUrl?.trim();
    if (cleanFallback) return cleanFallback;
    throw new BadRequestError(`${label} image is required`);
  }

  async apply(input: ResellerApplicationInput): Promise<{ applicationId: string; status: string }> {
    const userId = this.assertObjectId(input.userId, 'userId');
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) throw new NotFoundError('User not found');

    const dob = parseAdultDob(input.dateOfBirth);

    const existing = await this.prisma.resellerApplication.findUnique({ where: { userId } });
    if (existing?.status === 'approved') {
      throw new ConflictError('Your reseller application is already approved');
    }
    if (existing?.status === 'pending') {
      throw new ConflictError('You already have a pending reseller application');
    }

    const [selfieUrl, nidFrontUrl, nidBackUrl] = await Promise.all([
      this.resolveDocumentUrl(input.selfieFile, input.selfieUrl, 'Selfie'),
      this.resolveDocumentUrl(input.nidFrontFile, input.nidFrontUrl, 'NID Front'),
      this.resolveDocumentUrl(input.nidBackFile, input.nidBackUrl, 'NID Back'),
    ]);

    const app = await this.prisma.resellerApplication.upsert({
      where: { userId },
      update: {
        fullName: input.fullName.trim(),
        phone: input.phone.trim(),
        gender: input.gender,
        dateOfBirth: dob,
        selfieUrl,
        nidFrontUrl,
        nidBackUrl,
        status: 'pending',
        adminNote: null,
      },
      create: {
        userId,
        fullName: input.fullName.trim(),
        phone: input.phone.trim(),
        gender: input.gender,
        dateOfBirth: dob,
        selfieUrl,
        nidFrontUrl,
        nidBackUrl,
        status: 'pending',
      },
    });

    return {
      applicationId: app.id,
      status: app.status,
    };
  }

  async getMyApplication(userId: string): Promise<ResellerApplicationEntity | null> {
    const cleanUserId = this.assertObjectId(userId, 'userId');
    const app = await this.prisma.resellerApplication.findUnique({
      where: { userId: cleanUserId },
    });
    if (!app) return null;

    return {
      id: app.id,
      status: app.status,
      fullName: app.fullName,
      phone: app.phone,
      gender: app.gender,
      dateOfBirth: app.dateOfBirth.toISOString(),
      selfieUrl: app.selfieUrl,
      nidFrontUrl: app.nidFrontUrl,
      nidBackUrl: app.nidBackUrl,
      adminNote: app.adminNote,
      createdAt: app.createdAt.toISOString(),
    };
  }
}
