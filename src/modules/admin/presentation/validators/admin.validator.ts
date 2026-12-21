import {
  PaymentMethod,
  ResellerStatus,
  TopUpCategory,
  TopUpStatus,
  UserRole,
  WithdrawStatus,
} from '@prisma/client';
import { z } from 'zod';

const hexColorRegex = /^#[0-9A-Fa-f]{6}$/;

export const listAdminOffersQuerySchema = z.object({
  isActive: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(100).optional(),
});

export const createAdminOfferSchema = z.object({
  title: z.string().trim().min(2, 'Title is required').max(120),
  description: z.string().trim().min(4, 'Description is required').max(500),
  tag: z.string().trim().min(2, 'Tag is required').max(40),
  rewardText: z.string().trim().min(2, 'Reward text is required').max(80),
  validUntil: z.string().trim().min(2, 'Validity text is required').max(80),
  accentColor: z
    .string()
    .trim()
    .regex(hexColorRegex, 'Accent color must be a 6-digit hex color like #FF1F6D')
    .optional(),
  isActive: z.boolean().optional(),
});

export const updateAdminOfferSchema = createAdminOfferSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update an offer',
  });

export const listAdminTopUpPackagesQuerySchema = z.object({
  category: z.nativeEnum(TopUpCategory).optional(),
  isActive: z.enum(['true', 'false']).optional(),
});

export const createAdminTopUpPackageSchema = z.object({
  category: z.nativeEnum(TopUpCategory),
  amount: z.number().int().positive('Diamond amount must be positive').max(100_000_000),
  originalAmount: z.number().int().positive().max(100_000_000).nullable().optional(),
  priceBdt: z.number().positive('Price in BDT must be positive').max(10_000_000),
  clusterCount: z.number().int().min(1).max(6).optional(),
  isPopular: z.boolean().optional(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});

export const updateAdminTopUpPackageSchema = createAdminTopUpPackageSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided to update a package',
  });

export const upsertAdminPaymentMethodSchema = z.object({
  method: z.nativeEnum(PaymentMethod),
  accountNumber: z.string().trim().min(11, 'Payment number must be at least 11 digits').max(20),
  accountType: z.string().trim().min(2).max(40).optional(),
  instructions: z.string().trim().min(2).max(240).optional(),
  isEnabled: z.boolean().optional(),
});

export const listAdminTopUpOrdersQuerySchema = z.object({
  status: z.nativeEnum(TopUpStatus).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const rejectAdminTopUpOrderSchema = z.object({
  reason: z.string().trim().min(2).max(200).optional(),
});

export const updateAdminWithdrawConfigSchema = z.object({
  beansPerUnit: z.number().int().positive('Points/Beans per unit must be positive').max(10_000_000),
  bdtPerUnit: z.number().positive('BDT per unit must be positive').max(10_000_000),
  minWithdrawBeans: z
    .number()
    .int()
    .positive('Minimum beans must be positive')
    .max(10_000_000)
    .optional(),
  presetAmounts: z.array(z.number().int().positive()).min(1).max(8).optional(),
});

export const listAdminWithdrawsQuerySchema = z.object({
  status: z.nativeEnum(WithdrawStatus).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const adminWithdrawActionNoteSchema = z.object({
  adminNote: z.string().trim().max(240).optional(),
});

export const listAdminResellersQuerySchema = z.object({
  status: z.nativeEnum(ResellerStatus).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const adminResellerActionNoteSchema = z.object({
  adminNote: z.string().trim().max(240).optional(),
});

export const listAdminUsersQuerySchema = z.object({
  status: z.enum(['all', 'active', 'suspended', 'banned']).optional(),
  role: z.nativeEnum(UserRole).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const banAdminUserSchema = z.object({
  permanent: z.boolean().optional(),
  durationHours: z.coerce.number().positive().max(8760).optional(),
  reason: z.string().trim().max(240).optional(),
});

export const updateAdminUserRoleSchema = z.object({
  role: z.nativeEnum(UserRole),
});

export const updateAdminUserVipSchema = z.object({
  isVip: z.boolean(),
  vipTier: z.string().trim().max(40).nullable().optional(),
});

export const updateAdminUserWalletSchema = z
  .object({
    diamonds: z.number().int().min(0, 'Diamonds cannot be negative').max(1_000_000_000).optional(),
    beans: z.number().int().min(0, 'Beans cannot be negative').max(1_000_000_000).optional(),
    diamondsDelta: z.number().int().min(-1_000_000_000).max(1_000_000_000).optional(),
    beansDelta: z.number().int().min(-1_000_000_000).max(1_000_000_000).optional(),
    note: z.string().trim().max(240).optional(),
  })
  .refine(
    (data) =>
      data.diamonds !== undefined ||
      data.beans !== undefined ||
      data.diamondsDelta !== undefined ||
      data.beansDelta !== undefined,
    {
      message: 'Provide at least one wallet field (diamonds, beans, diamondsDelta, or beansDelta)',
    },
  )
  .refine(
    (data) =>
      !(data.diamonds !== undefined && data.diamondsDelta !== undefined) &&
      !(data.beans !== undefined && data.beansDelta !== undefined),
    {
      message: 'Cannot specify both an exact balance and a delta for the same currency',
    },
  );

export const grantAdminUserWalletBonusSchema = z
  .object({
    bonusId: z.string().uuid(),
    diamondsDelta: z.number().int().min(0).max(1_000_000_000),
    beansDelta: z.number().int().min(0).max(1_000_000_000),
  })
  .strict()
  .refine(({ diamondsDelta, beansDelta }) => diamondsDelta > 0 || beansDelta > 0, {
    message: 'Enter a positive amount of Diamonds or Beans',
  });

export const listAdminReportsQuerySchema = z.object({
  status: z.enum(['ALL', 'OPEN', 'REVIEWED', 'DISMISSED']).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const updateAdminReportStatusSchema = z.object({
  status: z.enum(['OPEN', 'REVIEWED', 'DISMISSED']),
});

export const updateAdminLegalConfigSchema = z.object({
  termsContent: z
    .string()
    .trim()
    .min(10, 'Terms & Conditions must be at least 10 characters')
    .max(20000),
  privacyContent: z
    .string()
    .trim()
    .min(10, 'Privacy Policy must be at least 10 characters')
    .max(20000),
});
