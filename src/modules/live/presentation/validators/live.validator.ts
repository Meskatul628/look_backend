import { z } from 'zod';

export const createRoomSchema = z.object({
  mode: z.enum(['live', 'party']).default('live'),
  title: z.string().trim().max(100).optional(),
});

export const togglePkSchema = z.object({
  opponentHostId: z.string().optional(),
});
