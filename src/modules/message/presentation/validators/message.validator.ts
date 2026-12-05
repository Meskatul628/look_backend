import { z } from 'zod';

export const sendMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  type: z.enum(['TEXT', 'GIFT', 'IMAGE']).optional(),
  giftPayload: z.record(z.unknown()).optional(),
  clientMessageId: z.string().trim().max(120).optional(),
  replyToMessageId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, 'Invalid replyToMessageId')
    .optional(),
});
