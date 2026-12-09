import { z } from 'zod';

export const sendMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  type: z.enum(['TEXT', 'GIFT', 'IMAGE', 'VIDEO', 'AUDIO']).optional(),
  giftPayload: z.record(z.unknown()).optional(),
  clientMessageId: z.string().trim().max(120).optional(),
  replyToMessageId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, 'Invalid replyToMessageId')
    .optional(),
});

export const sendMediaMessageSchema = z.object({
  text: z.string().trim().max(2000).optional(),
  durationMs: z.coerce.number().int().min(0).max(600000).optional(),
  clientMessageId: z.string().trim().max(120).optional(),
  replyToMessageId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, 'Invalid replyToMessageId')
    .optional(),
});
