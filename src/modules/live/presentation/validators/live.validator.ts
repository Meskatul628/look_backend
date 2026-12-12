import { z } from 'zod';

export const createRoomSchema = z.object({
  mode: z.enum(['live', 'party']).default('live'),
  title: z.string().trim().max(100).optional(),
  /** Diamonds a Live Now guest pays per minute (0 = free). */
  callRate: z.coerce.number().int().min(0).max(100000).optional(),
  /** Party only: guest seats (1-15). Live Now always has 4. */
  maxSeats: z.coerce.number().int().min(1).max(15).optional(),
});

/** Joining Live Now: the guest's own private-call price (diamonds/min). */
export const multiGuestRequestSchema = z
  .object({
    callRate: z.coerce.number().int().min(1).max(100000).optional(),
  })
  .default({});

export const togglePkSchema = z.object({
  opponentHostId: z.string().optional(),
});

export const pkModeSchema = z.object({ on: z.boolean() });

export const pkStartSchema = z.object({ minutes: z.number().int().min(1).max(30) });

export const pkAcceptSchema = z
  .object({ callRate: z.number().int().min(1).max(100000).optional() })
  .default({});

export const guestTargetSchema = z.object({
  userId: z
    .string()
    .trim()
    .regex(/^[a-fA-F0-9]{24}$/, 'Invalid userId'),
});
