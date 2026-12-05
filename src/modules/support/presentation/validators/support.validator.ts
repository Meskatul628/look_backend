import { z } from 'zod';

export const createTicketSchema = z.object({
  email: z.string().trim().email(),
  subject: z.string().trim().min(2).max(120),
  message: z.string().trim().min(5).max(2000),
});
