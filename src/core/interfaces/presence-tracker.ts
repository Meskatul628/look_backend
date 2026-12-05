export interface UserPresenceStatus {
  isOnline: boolean;
  lastSeenAt: string | null;
}

export interface UserPresenceRecord {
  id: string;
  isOnline: boolean;
  lastSeenAt: Date | null;
}

/**
 * Domain/Application port for querying live socket presence state.
 */
export interface IPresenceTracker {
  isUserOnline(userId: string): boolean;
  getOnlineUserIds(): string[];
}

/**
 * Persistence port for reading/updating user presence outside Socket.IO transport.
 */
export interface IPresenceStore {
  updateUserPresence(userId: string, isOnline: boolean, at: Date): Promise<void>;
  getPresenceBatch(userIds: string[]): Promise<UserPresenceRecord[]>;
}
