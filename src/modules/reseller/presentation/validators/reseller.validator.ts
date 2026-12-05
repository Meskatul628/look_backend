import { z } from 'zod';

export const resellerApplySchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(8).max(24),
  gender: z.enum(['Male', 'Female', 'Other']),
  dateOfBirth: z.string().min(4),
});
