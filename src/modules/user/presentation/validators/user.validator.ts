import { z } from 'zod';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  bio: z.string().trim().max(300).optional(),
  phone: z.string().trim().max(24).optional(),
  dateOfBirth: z.string().trim().optional(),
  country: z.string().trim().max(60).optional(),
  countryFlag: z.string().trim().max(16).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6).max(128),
});

export const reportUserSchema = z.object({
  reason: z.string().trim().min(2).max(120),
  details: z.string().trim().max(500).optional(),
});

export const updateCallRateSchema = z.object({
  callCoinsPerMinute: z.coerce.number().int().min(1).max(100000),
});
