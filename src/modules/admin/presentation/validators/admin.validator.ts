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
