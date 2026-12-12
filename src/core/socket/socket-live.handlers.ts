import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  socketLiveCommentSchema,
  socketLiveHeartSchema,
  socketLiveJoinSchema,
} from '../validators/common.validator';
import { z } from 'zod';
import { SocketEvents } from './socket-events';

const socketGiftSendSchema = z.object({
  giftId: z.string().min(1),
  quantity: z.number().int().positive().max(9999),
  recipientId: z.string().regex(/^[a-fA-F0-9]{24}$/, 'Invalid recipientId'),
  contextType: z.enum(['LIVE_ROOM', 'MEDIA_POST', 'CHAT']),
  contextId: z.string().optional(),
});

export interface SocketLiveHandlers {
  joinRoom: (userId: string, roomId: string) => Promise<{ viewerCount: number }>;
  leaveRoom: (userId: string, roomId: string) => Promise<{ viewerCount: number }>;
  incrementHearts: (roomId: string, count: number) => Promise<{ totalHearts: number }>;
  getSenderSummary: (userId: string) => Promise<{
    userId: string;
    userName: string;
    userAvatar?: string | null;
    userLevel: number;
    isVip: boolean;
  }>;
  /** Sends a gift (same as POST /wallet/gifts/send, but over the socket). */
  sendGift?: (
    userId: string,
    input: {
      giftId: string;
      quantity: number;
      recipientId: string;
      contextType: 'LIVE_ROOM' | 'MEDIA_POST' | 'CHAT';
      contextId?: string;
    },
  ) => Promise<unknown>;
  /** Ends every live this user is hosting (their app went away). */
  endRoomsOfHost?: (hostId: string) => Promise<{ ended: number }>;
  /** Saves a comment (with sender name/avatar) and returns it. */
  addComment?: (
    userId: string,
    roomId: string,
    message: string,
  ) => Promise<{
    id: string;
    userId: string;
    userName: string;
    userAvatar: string | null;
    userLevel: number;
    isVip: boolean;
    message: string;
    createdAt: string;
    isPrivate?: boolean;
    /** Set for private-call comments: deliver to these users only. */
    visibleTo?: string[];
  }>;
}

/** Minimum time between two comments from the same connection. */
export const LIVE_COMMENT_MIN_INTERVAL_MS = 700;

type AckCallback = (res: { ok: boolean; data?: unknown; error?: string }) => void;

export function registerLiveSocketHandlers(
  io: SocketIOServer,
  socket: Socket,
  userId: string,
  joinedLiveRooms: Set<string>,
  liveHandlers?: SocketLiveHandlers,
): void {
  let lastCommentAt = 0;

  // Gifts over the socket: no new HTTP request per gift, so it reaches
  // the room right away.
  socket.on(SocketEvents.LIVE_GIFT_SEND, async (payload: unknown, ack?: AckCallback) => {
    try {
      if (!liveHandlers?.sendGift) {
        ack?.({ ok: false, error: 'Gifts over the socket are not available' });
        return;
      }
      const parsed = socketGiftSendSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid gift' });
        return;
      }
      const data = await liveHandlers.sendGift(userId, parsed.data);
      ack?.({ ok: true, data });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not send the gift';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on(SocketEvents.LIVE_JOIN, async (payload: unknown, ack?: AckCallback) => {
    try {
      const parsed = socketLiveJoinSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid roomId' });
        return;
      }

      const { roomId } = parsed.data;
      const roomChannel = `live:${roomId}`;
      const alreadyInRoom = joinedLiveRooms.has(roomId);
      await socket.join(roomChannel);
      joinedLiveRooms.add(roomId);

      if (liveHandlers && !alreadyInRoom) {
        const res = await liveHandlers.joinRoom(userId, roomId);
        io.to(roomChannel).emit(SocketEvents.LIVE_VIEWER_COUNT, {
          roomId,
          viewerCount: res.viewerCount,
        });
        ack?.({ ok: true, data: { roomId, viewerCount: res.viewerCount } });
        return;
      }
      ack?.({ ok: true, data: { roomId } });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to join live room';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on(SocketEvents.LIVE_LEAVE, async (payload: unknown, ack?: AckCallback) => {
    try {
      const parsed = socketLiveJoinSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid roomId' });
        return;
      }

      const { roomId } = parsed.data;
      const roomChannel = `live:${roomId}`;
      await socket.leave(roomChannel);
      const wasInRoom = joinedLiveRooms.delete(roomId);

      if (liveHandlers && wasInRoom) {
        const res = await liveHandlers.leaveRoom(userId, roomId).catch(() => null);
        if (res) {
          io.to(roomChannel).emit(SocketEvents.LIVE_VIEWER_COUNT, {
            roomId,
            viewerCount: res.viewerCount,
          });
        }
      }
      ack?.({ ok: true, data: { roomId, left: true } });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to leave live room';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on(SocketEvents.LIVE_COMMENT, async (payload: unknown, ack?: AckCallback) => {
    try {
      const parsed = socketLiveCommentSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid live comment' });
        return;
      }

      const { roomId, message, clientId } = parsed.data;
      if (!joinedLiveRooms.has(roomId)) {
        ack?.({ ok: false, error: 'Join the live before commenting' });
        return;
      }
      const now = Date.now();
      if (now - lastCommentAt < LIVE_COMMENT_MIN_INTERVAL_MS) {
        ack?.({ ok: false, error: 'You are commenting too fast' });
        return;
      }
      lastCommentAt = now;

      let commentPayload: Record<string, unknown>;
      let privateTo: string[] | null = null;
      if (liveHandlers?.addComment) {
        const { visibleTo, ...saved } = await liveHandlers.addComment(userId, roomId, message);
        if (visibleTo && visibleTo.length > 0) privateTo = visibleTo;
        commentPayload = { ...saved, roomId, clientId };
      } else {
        const sender = liveHandlers
          ? await liveHandlers.getSenderSummary(userId)
          : { userId, userName: 'Viewer', userLevel: 0, isVip: false, userAvatar: null };
        commentPayload = {
          roomId,
          userId: sender.userId,
          userName: sender.userName,
          userAvatar: sender.userAvatar ?? null,
          userLevel: sender.userLevel,
          isVip: sender.isVip,
          message,
          clientId,
          createdAt: new Date().toISOString(),
        };
      }

      if (privateTo) {
        // Private call: only the host and the caller get it, never the room.
        let target = io.to(`user:${privateTo[0]}`);
        for (const id of privateTo.slice(1)) target = target.to(`user:${id}`);
        target.emit(SocketEvents.LIVE_COMMENT_BROADCAST, commentPayload);
      } else {
        io.to(`live:${roomId}`).emit(SocketEvents.LIVE_COMMENT_BROADCAST, commentPayload);
      }
      ack?.({ ok: true, data: commentPayload });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to send live comment';
      ack?.({ ok: false, error: message });
    }
  });

  socket.on(SocketEvents.LIVE_HEART, async (payload: unknown, ack?: AckCallback) => {
    try {
      const parsed = socketLiveHeartSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid heart payload' });
        return;
      }

      const { roomId, count } = parsed.data;
      const heartRes = liveHandlers
        ? await liveHandlers.incrementHearts(roomId, count)
        : { totalHearts: count };

      const broadcastPayload = {
        roomId,
        userId,
        count,
        totalHearts: heartRes.totalHearts,
      };

      io.to(`live:${roomId}`).emit(SocketEvents.LIVE_HEART_BROADCAST, broadcastPayload);
      ack?.({ ok: true, data: broadcastPayload });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to send heart';
      ack?.({ ok: false, error: message });
    }
  });
}
