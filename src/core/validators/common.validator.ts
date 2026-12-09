import { z } from 'zod';

export const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

export const objectIdSchema = z
  .string()
  .trim()
  .regex(OBJECT_ID_REGEX, 'Must be a valid 24-character ObjectId');

export const objectIdOrMeSchema = z
  .string()
  .trim()
  .refine((val) => val === 'me' || OBJECT_ID_REGEX.test(val), {
    message: 'Must be "me" or a valid 24-character ObjectId',
  });

export const paginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .passthrough();

export const mediaFeedQuerySchema = z
  .object({
    authorId: objectIdOrMeSchema.optional(),
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .passthrough();

export const messageContactsQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .passthrough();

export const offersListQuerySchema = z
  .object({
    filter: z.enum(['all', 'new']).optional(),
  })
  .passthrough();

export function objectIdParamSchema<K extends string>(...paramNames: K[]) {
  const shape = {} as Record<K, typeof objectIdSchema>;
  for (const name of paramNames) {
    shape[name] = objectIdSchema;
  }
  return z.object(shape);
}

// ---------------------------------------------------------------------------
// Socket.IO payload validation schemas
// ---------------------------------------------------------------------------

export const socketChatSendSchema = z.object({
  peerId: objectIdSchema,
  text: z.string().trim().min(1, 'Message text cannot be empty').max(4000),
  type: z.enum(['TEXT', 'GIFT', 'IMAGE']).optional().default('TEXT'),
  giftPayload: z.record(z.unknown()).optional(),
  clientMessageId: z.string().trim().max(128).optional(),
  replyToMessageId: objectIdSchema.optional(),
});

export const socketChatMarkReadSchema = z
  .object({
    conversationId: objectIdSchema.optional(),
    peerId: objectIdSchema.optional(),
  })
  .refine((val) => Boolean(val.conversationId || val.peerId), {
    message: 'conversationId or peerId is required',
  });

export const socketChatTypingSchema = z.object({
  peerId: objectIdSchema,
  conversationId: z.string().trim().max(64).optional().default(''),
  isTyping: z.boolean().optional().default(false),
});

export const socketPresenceQuerySchema = z.object({
  userIds: z.array(objectIdSchema).max(100).default([]),
});

export const socketLiveJoinSchema = z.object({
  roomId: objectIdSchema,
});

export const socketLiveCommentSchema = z.object({
  roomId: objectIdSchema,
  message: z.string().trim().min(1, 'Comment cannot be empty').max(300),
  /** Echoed back so the sender can match its optimistic comment. */
  clientId: z.string().trim().max(64).optional(),
});

export const socketLiveHeartSchema = z.object({
  roomId: objectIdSchema,
  count: z.coerce.number().int().min(1).max(50).optional().default(1),
});
