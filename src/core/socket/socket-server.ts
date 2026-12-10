import { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server as SocketIOServer } from 'socket.io';
import { env } from '../config/env';
import { IPresenceStore } from '../interfaces/presence-tracker';
import { verifyUserStanding } from '../middleware/auth.middleware';
import { logger } from '../logger/logger';
import { metricsRegistry } from '../observability/metrics';
import { createRedisPubSubPair } from '../redis/redis-client';
import { AccessTokenPayload, verifyAccessToken } from '../utils/jwt';
import {
  socketChatMarkReadSchema,
  socketChatSendSchema,
  socketChatTypingSchema,
  socketPresenceQuerySchema,
} from '../validators/common.validator';
import { SocketEvents } from './socket-events';
import { registerLiveSocketHandlers, SocketLiveHandlers } from './socket-live.handlers';
import { InMemoryPresenceTracker, SocketRealtimePublisher } from './socket-realtime.adapter';

export interface SocketMessageHandlers {
  sendMessage: (
    userId: string,
    peerId: string,
    text: string,
    options?: {
      type?: 'TEXT' | 'GIFT' | 'IMAGE';
      giftPayload?: Record<string, unknown>;
      clientMessageId?: string;
      replyToMessageId?: string;
    },
  ) => Promise<unknown>;
  markConversationRead: (userId: string, conversationId: string) => Promise<unknown>;
  markPeerMessagesRead: (userId: string, peerId: string) => Promise<unknown>;
  markPendingMessagesDelivered: (recipientId: string) => Promise<number>;
}

export type { SocketLiveHandlers } from './socket-live.handlers';

export interface SocketServerDeps {
  messageHandlers?: SocketMessageHandlers;
  liveHandlers?: SocketLiveHandlers;
  presenceTracker?: InMemoryPresenceTracker;
  presenceStore?: IPresenceStore;
  realtimePublisher?: SocketRealtimePublisher;
  redisUrl?: string;
}

/**
 * Initializes Socket.IO with injected presence, message/live ports & optional Redis adapter.
 */
/** How long a dropped connection may stay away before leaving its lives. */
export const LIVE_RECONNECT_GRACE_MS = 60_000;

/** How long a host's dropped app may stay away before their live ends. */
export const LIVE_HOST_DROP_GRACE_MS = 8_000;

export function initSocketServer(
  httpServer: HttpServer,
  deps: SocketServerDeps = {},
): SocketIOServer {
  const { messageHandlers, liveHandlers, presenceStore, redisUrl } = deps;
  const presenceTracker = deps.presenceTracker ?? new InMemoryPresenceTracker();

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(','),
      credentials: true,
    },
  });

  let pubSubClients: ReturnType<typeof createRedisPubSubPair> | null = null;
  if (redisUrl && redisUrl.trim()) {
    pubSubClients = createRedisPubSubPair(redisUrl);
    io.adapter(createAdapter(pubSubClients.pubClient, pubSubClients.subClient));
    logger.info('Socket.IO Redis Pub/Sub adapter attached for horizontal scaling');
  }

  deps.realtimePublisher?.attachServer(io);

  io.use((socket, next) => {
    const authToken =
      (socket.handshake.auth?.token as string | undefined) ||
      socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');

    if (!authToken) {
      next(new Error('Unauthorized: missing token'));
      return;
    }

    let payload: AccessTokenPayload;
    try {
      payload = verifyAccessToken(authToken);
    } catch {
      next(new Error('Unauthorized: invalid token'));
      return;
    }

    void verifyUserStanding(payload.sub)
      .then(() => {
        (socket.data as { user: AccessTokenPayload }).user = payload;
        next();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Account blocked';
        next(new Error(msg));
      });
  });

  io.on('connection', (socket) => {
    const user = (socket.data as { user: AccessTokenPayload }).user;
    socket.join(`user:${user.sub}`);
    metricsRegistry.incrementActiveSockets();
    const joinedLiveRooms = new Set<string>();
    registerLiveSocketHandlers(io, socket, user.sub, joinedLiveRooms, liveHandlers);

    const wasOffline = presenceTracker.addSocket(user.sub, socket.id);
    logger.debug({ socketId: socket.id, userId: user.sub }, 'Socket connected');

    if (wasOffline) {
      const now = new Date();
      if (presenceStore) {
        void presenceStore.updateUserPresence(user.sub, true, now).catch(() => {});
      }

      io.emit(SocketEvents.USER_PRESENCE_UPDATE, {
        userId: user.sub,
        isOnline: true,
        lastSeenAt: now.toISOString(),
      });

      if (messageHandlers) {
        void messageHandlers.markPendingMessagesDelivered(user.sub).catch(() => {});
      }
    }

    socket.on(
      SocketEvents.CHAT_SEND,
      async (
        payload: unknown,
        ack?: (res: { ok: boolean; data?: unknown; error?: string }) => void,
      ) => {
        try {
          if (!messageHandlers) {
            ack?.({ ok: false, error: 'Message handlers not initialized' });
            return;
          }
          const parsed = socketChatSendSchema.safeParse(payload);
          if (!parsed.success) {
            ack?.({
              ok: false,
              error: parsed.error.issues[0]?.message ?? 'Invalid chat payload',
            });
            return;
          }
          const data = parsed.data;
          const message = await messageHandlers.sendMessage(user.sub, data.peerId, data.text, {
            type: data.type,
            giftPayload: data.giftPayload,
            clientMessageId: data.clientMessageId,
            replyToMessageId: data.replyToMessageId,
          });
          ack?.({ ok: true, data: message });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to send message';
          ack?.({ ok: false, error: message });
        }
      },
    );

    socket.on(
      SocketEvents.CHAT_MARK_READ,
      async (
        payload: unknown,
        ack?: (res: { ok: boolean; data?: unknown; error?: string }) => void,
      ) => {
        try {
          if (!messageHandlers) {
            ack?.({ ok: false, error: 'Message handlers not initialized' });
            return;
          }
          const parsed = socketChatMarkReadSchema.safeParse(payload);
          if (!parsed.success) {
            ack?.({
              ok: false,
              error: parsed.error.issues[0]?.message ?? 'conversationId or peerId is required',
            });
            return;
          }
          const { conversationId, peerId } = parsed.data;

          if (conversationId) {
            const result = await messageHandlers.markConversationRead(user.sub, conversationId);
            ack?.({ ok: true, data: result });
            return;
          }
          if (peerId) {
            const result = await messageHandlers.markPeerMessagesRead(user.sub, peerId);
            ack?.({ ok: true, data: result });
            return;
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Failed to mark read';
          ack?.({ ok: false, error: message });
        }
      },
    );

    socket.on(SocketEvents.CHAT_TYPING, (payload: unknown) => {
      const parsed = socketChatTypingSchema.safeParse(payload);
      if (!parsed.success) return;
      io.to(`user:${parsed.data.peerId}`).emit(SocketEvents.CHAT_TYPING_UPDATE, {
        conversationId: parsed.data.conversationId,
        userId: user.sub,
        isTyping: parsed.data.isTyping,
      });
    });

    socket.on(
      SocketEvents.USER_PRESENCE_QUERY,
      async (
        payload: unknown,
        ack?: (res: {
          ok: boolean;
          data?: Record<string, { isOnline: boolean; lastSeenAt: string | null }>;
        }) => void,
      ) => {
        try {
          const parsed = socketPresenceQuerySchema.safeParse(payload ?? {});
          if (!parsed.success || parsed.data.userIds.length === 0) {
            ack?.({ ok: true, data: {} });
            return;
          }
          const ids = parsed.data.userIds;

          const result: Record<string, { isOnline: boolean; lastSeenAt: string | null }> = {};
          if (presenceStore) {
            const users = await presenceStore.getPresenceBatch(ids);
            for (const u of users) {
              result[u.id] = {
                isOnline: presenceTracker.isUserOnline(u.id) || u.isOnline,
                lastSeenAt: u.lastSeenAt ? u.lastSeenAt.toISOString() : null,
              };
            }
          } else {
            for (const id of ids) {
              result[id] = {
                isOnline: presenceTracker.isUserOnline(id),
                lastSeenAt: null,
              };
            }
          }
          ack?.({ ok: true, data: result });
        } catch {
          ack?.({ ok: true, data: {} });
        }
      },
    );

    socket.on('disconnect', (reason) => {
      metricsRegistry.decrementActiveSockets();
      logger.debug({ socketId: socket.id, userId: user.sub, reason }, 'Socket disconnected');
      // The host's app dropped (network gone, app killed): end their live for
      // everyone after a few seconds unless they are back already.
      if (liveHandlers?.endRoomsOfHost) {
        const hostId = user.sub;
        const endTimer = setTimeout(() => {
          if (presenceTracker.isUserOnline(hostId)) return;
          void liveHandlers.endRoomsOfHost?.(hostId).catch(() => {});
        }, LIVE_HOST_DROP_GRACE_MS);
        endTimer.unref?.();
      }
      if (liveHandlers && joinedLiveRooms.size > 0) {
        // A phone that locks or switches network drops its socket for a
        // moment. Wait before taking the user out of the live (and off a
        // guest seat or private call); if they are back by then, keep them.
        const rooms = Array.from(joinedLiveRooms);
        joinedLiveRooms.clear();
        const userId = user.sub;
        const timer = setTimeout(() => {
          if (presenceTracker.isUserOnline(userId)) return;
          for (const roomId of rooms) {
            void liveHandlers
              .leaveRoom(userId, roomId)
              .then((res) => {
                io.to(`live:${roomId}`).emit(SocketEvents.LIVE_VIEWER_COUNT, {
                  roomId,
                  viewerCount: res.viewerCount,
                });
              })
              .catch(() => {});
          }
        }, LIVE_RECONNECT_GRACE_MS);
        timer.unref?.();
      }
      const wentOffline = presenceTracker.removeSocket(user.sub, socket.id);
      if (wentOffline) {
        const now = new Date();
        if (presenceStore) {
          void presenceStore.updateUserPresence(user.sub, false, now).catch(() => {});
        }
        io.emit(SocketEvents.USER_PRESENCE_UPDATE, {
          userId: user.sub,
          isOnline: false,
          lastSeenAt: now.toISOString(),
        });
      }
    });
  });

  io.on('close', () => {
    deps.realtimePublisher?.attachServer(null);
    presenceTracker.clear();
    metricsRegistry.setActiveSockets(0);
    if (pubSubClients) {
      void pubSubClients.pubClient.quit().catch(() => undefined);
      void pubSubClients.subClient.quit().catch(() => undefined);
      pubSubClients = null;
    }
  });

  return io;
}
