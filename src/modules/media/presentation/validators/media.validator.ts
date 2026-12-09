import { z } from 'zod';

export const createPostSchema = z.object({
  content: z.string().trim().max(1000).optional().default(''),
});

export const updatePostSchema = z.object({
  content: z.string().trim().max(1000).optional().default(''),
  keepMediaUrls: z.string().optional(),
});

export const createCommentSchema = z.object({
  content: z.string().trim().min(1).max(500),
});
