import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { createApp } from '../src/app';
import { createContainer } from '../src/core/di/container';
import { signAccessToken } from '@core/utils/jwt';
import { PrismaMessageRepository } from '@modules/message/data/repositories/prisma-message.repository';

describe('Message Validation, Clean Architecture Ports & Integration Tests', () => {
  const userA = '6b0bc4a172aae9e26c3700e1';
  const userB = '6b0bc4a172aae9e26c3700e2';
  const tokenA = signAccessToken({ sub: userA, role: 'USER', isGuest: false });

  it('rejects unauthenticated requests and invalid ObjectId/pagination parameters', async () => {
    const app = createApp(createContainer({ checkDatabaseHealth: async () => true }));

    const unauth = await request(app).get('/api/v1/messages/conversations');
    expect(unauth.status).toBe(401);

    const badParam = await request(app)
      .get('/api/v1/messages/conversations/not-an-objectid/messages')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(badParam.status).toBe(400);
    expect(badParam.body.error.code).toBe('VALIDATION_ERROR');

    const badQuery = await request(app)
      .get(`/api/v1/messages/conversations/${userB}/messages?page=0&limit=500`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(badQuery.status).toBe(400);
    expect(badQuery.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('sends message through injected controller & repository ports cleanly', async () => {
    const emitToUsers = vi.fn();
    const realtime = {
      emitToUser: vi.fn(),
      emitToUsers,
      broadcast: vi.fn(),
    };
    const presence = {
      isUserOnline: vi.fn().mockReturnValue(true),
      getOnlineUserIds: vi.fn().mockReturnValue([userB]),
    };

    const mockCreated = {
      id: '6b0bc4a172aae9e26c3700f9',
      conversationId: '6b0bc4a172aae9e26c3700fa',
      senderId: userA,
      type: 'TEXT',
      text: 'Hello via DI!',
      giftPayload: null,
      replyTo: null,
      isRead: false,
      deliveredAt: new Date(),
      readAt: null,
      createdAt: new Date(),
    };

    const mockPrisma = {
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ id: userA, name: 'User A' })
          .mockResolvedValueOnce({ id: userB, name: 'User B', isOnline: false }),
      },
      userBlock: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          conversation: {
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ id: mockCreated.conversationId }),
          },
          chatMessage: {
            create: vi.fn().mockResolvedValue(mockCreated),
          },
        }),
      ),
    } as unknown as PrismaClient;

    const repo = new PrismaMessageRepository(mockPrisma, realtime, presence);
    const entity = await repo.sendMessage(userA, userB, 'Hello via DI!', {
      clientMessageId: 'cli_test_1',
    });

    expect(entity.recipientId).toBe(userB);
    expect(entity.deliveredAt).toBeTruthy();
    expect(presence.isUserOnline).toHaveBeenCalledWith(userB);
    expect(emitToUsers).toHaveBeenCalledWith(
      [userB, userA],
      'chat:new_message',
      expect.objectContaining({ id: mockCreated.id, text: 'Hello via DI!' }),
    );
  });

  it('routes HTTP POST /messages/conversations/:peerId/messages via createApp(container)', async () => {
    const baseContainer = createContainer({ checkDatabaseHealth: async () => true });
    const spySend = vi.fn().mockResolvedValue({
      id: '6b0bc4a172aae9e26c3700f9',
      conversationId: '6b0bc4a172aae9e26c3700fa',
      senderId: userA,
      recipientId: userB,
      type: 'TEXT',
      text: 'Supertest DI message',
      giftPayload: null,
      replyTo: null,
      isRead: false,
      deliveredAt: null,
      readAt: null,
      createdAt: new Date().toISOString(),
    });
    baseContainer.controllers.message = {
      ...baseContainer.controllers.message,
      sendMessage: async (req, res) => {
        const result = await spySend(req.user!.sub, req.params.peerId, req.body.text);
        res.status(201).json({ success: true, message: 'Message sent', data: result });
      },
    };

    const app = createApp(baseContainer);
    const res = await request(app)
      .post(`/api/v1/messages/conversations/${userB}/messages`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ text: 'Supertest DI message' });

    expect(res.status).toBe(201);
    expect(res.body.data.text).toBe('Supertest DI message');
    expect(spySend).toHaveBeenCalledWith(userA, userB, 'Supertest DI message');
  });
});
