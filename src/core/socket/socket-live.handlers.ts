import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  socketLiveCommentSchema,
  socketLiveHeartSchema,
  socketLiveJoinSchema,
} from '../validators/common.validator';
import { SocketEvents } from './socket-events';

export interface SocketLiveHandlers {
  joinRoom: (userId: string, roomId: string) => Promise<{ viewerCount: number }>;
  leaveRoom: (userId: string, roomId: string) => Promise<{ viewerCount: number }>;
  incrementHearts: (roomId: string, count: number) => Promise<{ totalHearts: number }>;
  getSenderSummary: (userId: string) => Promise<{
    userId: string;
    userName: string;
    userLevel: number;
    isVip: boolean;
  }>;
}

type AckCallback = (res: { ok: boolean; data?: unknown; error?: string }) => void;

export function registerLiveSocketHandlers(
  io: SocketIOServer,
  socket: Socket,
  userId: string,
  joinedLiveRooms: Set<string>,
  liveHandlers?: SocketLiveHandlers,
): void {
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

      const { roomId, message } = parsed.data;
      const sender = liveHandlers
        ? await liveHandlers.getSenderSummary(userId)
        : { userId, userName: 'Viewer', userLevel: 0, isVip: false };

      const commentPayload = {
        roomId,
        userId: sender.userId,
        userName: sender.userName,
        userLevel: sender.userLevel,
        isVip: sender.isVip,
        message,
        createdAt: new Date().toISOString(),
      };

      io.to(`live:${roomId}`).emit(SocketEvents.LIVE_COMMENT_BROADCAST, commentPayload);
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
