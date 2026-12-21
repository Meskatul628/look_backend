import Redis from 'ioredis';
import { PrismaClient } from '@prisma/client';
import { PrismaAdminRepository } from '@modules/admin/data/repositories/prisma-admin.repository';
import { AdminService } from '@modules/admin/domain/services/admin.service';
import { AdminController } from '@modules/admin/presentation/controllers/admin.controller';
import { PrismaAuthRepository } from '@modules/auth/data/repositories/prisma-auth.repository';
import { AuthService } from '@modules/auth/domain/services/auth.service';
import { AuthController } from '@modules/auth/presentation/controllers/auth.controller';
import { PrismaDiscoverRepository } from '@modules/discover/data/repositories/prisma-discover.repository';
import { DiscoverService } from '@modules/discover/domain/services/discover.service';
import { DiscoverController } from '@modules/discover/presentation/controllers/discover.controller';
import { PrismaInvitationRepository } from '@modules/invitation/data/repositories/prisma-invitation.repository';
import { InvitationService } from '@modules/invitation/domain/services/invitation.service';
import { InvitationController } from '@modules/invitation/presentation/controllers/invitation.controller';
import { PrismaLiveRepository } from '@modules/live/data/repositories/prisma-live.repository';
import { LiveService } from '@modules/live/domain/services/live.service';
import { LiveController } from '@modules/live/presentation/controllers/live.controller';
import { LivePkController } from '@modules/live/presentation/controllers/live-pk.controller';
import { PrismaLivePkRepository } from '@modules/live/data/repositories/prisma-live-pk.repository';
import { LivePkService } from '@modules/live/domain/services/live-pk.service';
import { PrismaMediaRepository } from '@modules/media/data/repositories/prisma-media.repository';
import { MediaService } from '@modules/media/domain/services/media.service';
import { MediaController } from '@modules/media/presentation/controllers/media.controller';
import { PrismaMessageRepository } from '@modules/message/data/repositories/prisma-message.repository';
import { MessageService } from '@modules/message/domain/services/message.service';
import { MessageController } from '@modules/message/presentation/controllers/message.controller';
import { PrismaRankingRepository } from '@modules/ranking/data/repositories/prisma-ranking.repository';
import { RankingService } from '@modules/ranking/domain/services/ranking.service';
import { RankingController } from '@modules/ranking/presentation/controllers/ranking.controller';
import { PrismaResellerRepository } from '@modules/reseller/data/repositories/prisma-reseller.repository';
import { ResellerService } from '@modules/reseller/domain/services/reseller.service';
import { ResellerController } from '@modules/reseller/presentation/controllers/reseller.controller';
import { PrismaSupportRepository } from '@modules/support/data/repositories/prisma-support.repository';
import { SupportService } from '@modules/support/domain/services/support.service';
import { SupportController } from '@modules/support/presentation/controllers/support.controller';
import { PrismaUserRepository } from '@modules/user/data/repositories/prisma-user.repository';
import { UserService } from '@modules/user/domain/services/user.service';
import { UserController } from '@modules/user/presentation/controllers/user.controller';
import { PrismaWalletRepository } from '@modules/wallet/data/repositories/prisma-wallet.repository';
import { WalletService } from '@modules/wallet/domain/services/wallet.service';
import { WalletController } from '@modules/wallet/presentation/controllers/wallet.controller';
import { env } from '../config/env';
import {
  checkDatabaseHealth as defaultCheckDatabaseHealth,
  prisma as defaultPrisma,
} from '../database/prisma';
import { PrismaPresenceStore } from '../database/prisma-presence.store';
import { IGoogleTokenVerifier } from '../interfaces/google-token-verifier';
import { IJobQueue } from '../interfaces/job-queue';
import { ILiveTokenProvider } from '../interfaces/live-token-provider';
import { IOtpSender, ISupportEmailSender } from '../interfaces/otp-sender';
import { IPresenceStore } from '../interfaces/presence-tracker';
import { IStorageProvider } from '../interfaces/storage-provider';
import { ForbiddenError } from '../errors/app-error';
import { IErrorTracker, createErrorTracker } from '../observability/error-tracker';
import { AccountStatusLoader, registerStandingGuard } from '../middleware/auth.middleware';
import { AgoraLiveTokenProvider } from '../providers/agora-token.provider';
import { CloudinaryStorageProvider } from '../providers/cloudinary-storage.provider';
import { ConsoleOtpProvider } from '../providers/console-otp.provider';
import { GoogleTokenInfoProvider } from '../providers/google-token.provider';
import { LocalStorageProvider } from '../providers/local-storage.provider';
import { MockLiveTokenProvider } from '../providers/mock-token.provider';
import { QueuedOtpSender } from '../providers/queued-otp.sender';
import { S3StorageProvider } from '../providers/s3-storage.provider';
import { SmtpOtpProvider } from '../providers/smtp-otp.provider';
import { BullMqJobQueue, InlineJobQueue } from '../queue/bullmq-queue.service';
import { createRedisClient } from '../redis/redis-client';
import { RedisPresenceStore } from '../redis/redis-presence.store';
import { SocketLiveHandlers, SocketMessageHandlers } from '../socket/socket-server';
import {
  InMemoryPresenceTracker,
  SocketRealtimePublisher,
} from '../socket/socket-realtime.adapter';

export interface AppContainer {
  liveTokenProvider: ILiveTokenProvider;
  otpSender: IOtpSender;
  storageProvider: IStorageProvider;
  realtimePublisher: SocketRealtimePublisher;
  presenceTracker: InMemoryPresenceTracker;
  presenceStore: IPresenceStore;
  jobQueue: IJobQueue;
  errorTracker: IErrorTracker;
  socketHandlers: SocketMessageHandlers;
  liveHandlers: SocketLiveHandlers;
  /** Charges Live Now guests per minute (driven by a timer in server.ts). */
  liveGuestBiller: { billDueGuests: (now?: Date) => Promise<{ charged: number; removed: number }> };
  /** Ends lives whose host app is no longer connected. */
  liveRoomSweeper: { sweep: () => Promise<{ ended: number }> };
  /** Ends PK battles that are over (time up, opponent left, live ended). */
  pkSweeper: { sweep: () => Promise<{ ended: number }> };
  checkDatabaseHealth: () => Promise<boolean>;
  loadAccountStatus: AccountStatusLoader;
  close: () => Promise<void>;
  controllers: {
    admin: AdminController;
    auth: AuthController;
    user: UserController;
    discover: DiscoverController;
    live: LiveController;
    livePk: LivePkController;
    wallet: WalletController;
    media: MediaController;
    message: MessageController;
    ranking: RankingController;
    invitation: InvitationController;
    reseller: ResellerController;
    support: SupportController;
  };
}

export interface ContainerOverrides {
  prisma?: PrismaClient;
  redisClient?: Redis | null;
  liveTokenProvider?: ILiveTokenProvider;
  otpSender?: IOtpSender;
  googleVerifier?: IGoogleTokenVerifier;
  storageProvider?: IStorageProvider;
  realtimePublisher?: SocketRealtimePublisher;
  presenceTracker?: InMemoryPresenceTracker;
  presenceStore?: IPresenceStore;
  jobQueue?: IJobQueue;
  errorTracker?: IErrorTracker;
  checkDatabaseHealth?: () => Promise<boolean>;
  loadAccountStatus?: AccountStatusLoader;
}

function isSupportEmailSender(candidate: unknown): candidate is ISupportEmailSender {
  return typeof (candidate as ISupportEmailSender | undefined)?.sendSupportEmail === 'function';
}

export function createContainer(overrides: ContainerOverrides = {}): AppContainer {
  const db = overrides.prisma ?? defaultPrisma;

  const shouldUseRedis = Boolean(env.REDIS_URL.trim()) && env.NODE_ENV !== 'test';
  const redisClient: Redis | null =
    overrides.redisClient !== undefined
      ? overrides.redisClient
      : shouldUseRedis
        ? createRedisClient(env.REDIS_URL, 'container')
        : null;

  const liveTokenProvider: ILiveTokenProvider =
    overrides.liveTokenProvider ??
    (env.LIVE_PROVIDER === 'agora' ? new AgoraLiveTokenProvider() : new MockLiveTokenProvider());

  const baseOtpSender: IOtpSender =
    overrides.otpSender ??
    (env.OTP_PROVIDER === 'smtp' && env.EMAIL_USER && env.EMAIL_PASS
      ? new SmtpOtpProvider()
      : new ConsoleOtpProvider());

  const storageProvider: IStorageProvider =
    overrides.storageProvider ??
    (env.STORAGE_PROVIDER === 's3'
      ? new S3StorageProvider()
      : env.STORAGE_PROVIDER === 'cloudinary'
        ? new CloudinaryStorageProvider()
        : new LocalStorageProvider());

  const realtimePublisher = overrides.realtimePublisher ?? new SocketRealtimePublisher();
  const presenceTracker = overrides.presenceTracker ?? new InMemoryPresenceTracker();
  const dbPresenceStore = new PrismaPresenceStore(db);
  const presenceStore =
    overrides.presenceStore ??
    (redisClient ? new RedisPresenceStore(redisClient, dbPresenceStore) : dbPresenceStore);

  const jobQueue: IJobQueue =
    overrides.jobQueue ??
    (redisClient
      ? new BullMqJobQueue(redisClient, baseOtpSender, realtimePublisher)
      : new InlineJobQueue(baseOtpSender, realtimePublisher));

  const otpSender: IOtpSender =
    !overrides.otpSender && redisClient ? new QueuedOtpSender(jobQueue) : baseOtpSender;

  const errorTracker: IErrorTracker = overrides.errorTracker ?? createErrorTracker();

  const googleVerifier = overrides.googleVerifier ?? new GoogleTokenInfoProvider();

  const authRepo = new PrismaAuthRepository(db, otpSender, undefined, googleVerifier);
  const userRepo = new PrismaUserRepository(db, storageProvider);
  const discoverRepo = new PrismaDiscoverRepository(db);
  const liveRepo = new PrismaLiveRepository(db);
  const liveService = new LiveService(
    liveRepo,
    liveTokenProvider,
    realtimePublisher,
    (id) => presenceTracker.isUserOnline(id),
  );
  const livePkService = new LivePkService(
    new PrismaLivePkRepository(db),
    liveRepo,
    (id) => presenceTracker.isUserOnline(id),
    realtimePublisher,
  );
  const walletRepo = new PrismaWalletRepository(db, realtimePublisher);
  const walletService = new WalletService(walletRepo);
  const mediaRepo = new PrismaMediaRepository(db, storageProvider);
  const messageRepo = new PrismaMessageRepository(
    db,
    realtimePublisher,
    presenceTracker,
    storageProvider,
  );
  const messageService = new MessageService(messageRepo);
  const rankingRepo = new PrismaRankingRepository(db);
  const invitationRepo = new PrismaInvitationRepository(db);
  const resellerRepo = new PrismaResellerRepository(db, storageProvider);
  const supportRepo = new PrismaSupportRepository(db, storageProvider);
  const adminRepo = new PrismaAdminRepository(db);
  const adminService = new AdminService(adminRepo, realtimePublisher);
  const loadAccountStatus: AccountStatusLoader =
    overrides.loadAccountStatus ??
    ((userId: string) =>
      db.user.findUnique({
        where: { id: userId },
        select: {
          isVerified: true,
          isGuest: true,
          isBanned: true,
          suspendedUntil: true,
          role: true,
        },
      }));

  registerStandingGuard(
    overrides.loadAccountStatus || !overrides.prisma
      ? async (userId: string) => {
          const status = await Promise.resolve()
            .then(() => loadAccountStatus(userId))
            .catch(() => null);
          if (!status) return;
          if (status.isBanned === true) {
            throw new ForbiddenError('Your account has been permanently suspended.');
          }
          if (status.suspendedUntil && status.suspendedUntil > new Date()) {
            throw new ForbiddenError(
              `Your account is suspended until ${status.suspendedUntil.toISOString()}.`,
            );
          }
        }
      : null,
  );

  const socketHandlers: SocketMessageHandlers = {
    sendMessage: (userId, peerId, text, options) =>
      messageService.sendMessage(userId, peerId, text, options),
    markConversationRead: (userId, conversationId) =>
      messageService.markConversationRead(userId, conversationId),
    markPeerMessagesRead: (userId, peerId) => messageService.markPeerMessagesRead(userId, peerId),
    markPendingMessagesDelivered: (recipientId) =>
      messageService.markPendingMessagesDelivered(recipientId),
  };

  const liveHandlers: SocketLiveHandlers = {
    joinRoom: async (userId, roomId) => {
      const joined = await liveService.joinRoom(userId, roomId);
      return { viewerCount: joined.room.viewerCount };
    },
    leaveRoom: (userId, roomId) => liveService.leaveRoom(userId, roomId),
    incrementHearts: (roomId, count) => liveService.incrementHearts(roomId, count),
    getSenderSummary: (userId) => liveService.getSenderSummary(userId),
    addComment: (userId, roomId, message) => liveService.addComment(userId, roomId, message),
    endRoomsOfHost: (hostId) => liveService.endRoomsOfHost(hostId),
    sendGift: (userId, input) => walletService.sendGift({ senderId: userId, ...input }),
  };

  const supportEmailSender = isSupportEmailSender(baseOtpSender) ? baseOtpSender : undefined;

  return {
    liveTokenProvider,
    otpSender,
    storageProvider,
    realtimePublisher,
    presenceTracker,
    presenceStore,
    jobQueue,
    errorTracker,
    socketHandlers,
    liveHandlers,
    liveGuestBiller: { billDueGuests: (now) => liveService.billDueGuests(now) },
    liveRoomSweeper: {
      sweep: () => liveService.endAbandonedRooms((id) => presenceTracker.isUserOnline(id), 15_000),
    },
    pkSweeper: { sweep: () => livePkService.sweep() },
    checkDatabaseHealth: overrides.checkDatabaseHealth ?? defaultCheckDatabaseHealth,
    loadAccountStatus,
    close: async () => {
      await jobQueue.close();
      if (redisClient && overrides.redisClient === undefined) {
        await redisClient.quit().catch(() => undefined);
      }
    },
    controllers: {
      admin: new AdminController(adminService),
      auth: new AuthController(new AuthService(authRepo)),
      user: new UserController(new UserService(userRepo)),
      discover: new DiscoverController(new DiscoverService(discoverRepo)),
      live: new LiveController(liveService),
      livePk: new LivePkController(livePkService),
      wallet: new WalletController(walletService),
      media: new MediaController(new MediaService(mediaRepo)),
      message: new MessageController(messageService),
      ranking: new RankingController(new RankingService(rankingRepo)),
      invitation: new InvitationController(new InvitationService(invitationRepo)),
      reseller: new ResellerController(new ResellerService(resellerRepo)),
      support: new SupportController(
        new SupportService(supportRepo, supportEmailSender, env.SUPPORT_EMAIL),
      ),
    },
  };
}
