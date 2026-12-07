import { z } from 'zod';

export const createTopUpOrderSchema = z.object({
  packageId: z.string().min(1),
  method: z.enum(['bKash', 'Nagad']),
  accountNumber: z.string().trim().min(11).max(20),
  gatewayTxnId: z.string().trim().optional(),
});

export const verifyPurchaseSchema = z.object({
  orderId: z.string().min(1),
  gatewayTxnId: z.string().trim().optional(),
});

export const sendGiftSchema = z.object({
  giftId: z.string().min(1),
  quantity: z.number().int().positive(),
  recipientId: z.string().min(1),
  contextType: z.enum(['LIVE_ROOM', 'MEDIA_POST', 'CHAT']),
  contextId: z.string().optional(),
});

export const createWithdrawSchema = z.object({
  beansAmount: z.number().int().positive(),
  method: z.enum(['bKash', 'Nagad']),
  accountNumber: z.string().trim().min(11).max(20),
});
