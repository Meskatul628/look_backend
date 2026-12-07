import { Server as SocketIOServer } from 'socket.io';
import { IPresenceTracker } from '../interfaces/presence-tracker';
import { IRealtimePublisher } from '../interfaces/realtime-publisher';

/**
 * Tracks active WebSocket connections per user in memory.
 */
export class InMemoryPresenceTracker implements IPresenceTracker {
  private readonly onlineSocketsByUser = new Map<string, Set<string>>();

  /**
   * Registers a socket connection for a user. Returns true if the user transitioned from offline to online.
   */
  addSocket(userId: string, socketId: string): boolean {
    const sockets = this.onlineSocketsByUser.get(userId) ?? new Set<string>();
    const wasOffline = sockets.size === 0;
    sockets.add(socketId);
    this.onlineSocketsByUser.set(userId, sockets);
    return wasOffline;
  }

  /**
   * Unregisters a socket connection for a user. Returns true if that was the user's last active socket.
   */
  removeSocket(userId: string, socketId: string): boolean {
    const sockets = this.onlineSocketsByUser.get(userId);
    if (!sockets) return false;
    sockets.delete(socketId);
    if (sockets.size === 0) {
      this.onlineSocketsByUser.delete(userId);
      return true;
    }
    return false;
  }

  isUserOnline(userId: string): boolean {
    const sockets = this.onlineSocketsByUser.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  getOnlineUserIds(): string[] {
    return Array.from(this.onlineSocketsByUser.keys());
  }

  clear(): void {
    this.onlineSocketsByUser.clear();
  }
}

/**
 * Socket.IO implementation of IRealtimePublisher.
 */
export class SocketRealtimePublisher implements IRealtimePublisher {
  private io: SocketIOServer | null = null;

  attachServer(io: SocketIOServer | null): void {
    this.io = io;
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    this.io?.to(`user:${userId}`).emit(event, payload);
  }

  emitToUsers(userIds: string[], event: string, payload: unknown): void {
    if (!this.io || userIds.length === 0) return;
    let emitter = this.io.to(`user:${userIds[0]}`);
    for (let i = 1; i < userIds.length; i += 1) {
      emitter = emitter.to(`user:${userIds[i]}`);
    }
    emitter.emit(event, payload);
  }

  emitToRoom(roomName: string, event: string, payload: unknown): void {
    this.io?.to(roomName).emit(event, payload);
  }

  broadcast(event: string, payload: unknown): void {
    this.io?.emit(event, payload);
  }

  disconnectUser(userId: string): void {
    if (!this.io) return;
    setTimeout(() => {
      this.io?.in(`user:${userId}`).disconnectSockets(true);
    }, 350);
  }
}
