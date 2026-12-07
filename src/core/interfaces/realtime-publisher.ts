/**
 * Domain/Application port for publishing real-time events to connected clients
 * without coupling modules to Socket.IO infrastructure.
 */
export interface IRealtimePublisher {
  emitToUser(userId: string, event: string, payload: unknown): void;
  emitToUsers(userIds: string[], event: string, payload: unknown): void;
  emitToRoom?(roomName: string, event: string, payload: unknown): void;
  broadcast(event: string, payload: unknown): void;
  disconnectUser?(userId: string): void;
}
