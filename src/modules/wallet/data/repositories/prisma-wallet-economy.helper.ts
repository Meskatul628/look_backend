import { PrismaClient } from '@prisma/client';
import { EconomyConstants, splitHostAndAdminShare } from '@core/constants/economy';
import { DEFAULT_GIFT_ITEMS } from '@core/constants/economy-catalog';
import { ErrorCodes } from '@core/constants/error-codes';
import { BadRequestError, ForbiddenError, NotFoundError } from '@core/errors/app-error';
import { IRealtimePublisher } from '@core/interfaces/realtime-publisher';
import { SocketEvents } from '@core/socket/socket-events';
import { runTxWithRetry } from '@core/utils/prisma-tx';
import { assertNotBlocked } from '@core/utils/user-block';
import { OBJECT_ID_REGEX } from '@core/validators/common.validator';
import { CreateWithdrawInput, SendGiftInput } from '../../domain/entities/wallet.entity';
import { creditAdminShare } from './admin-commission.helper';
import { assertValidObjectId } from './prisma-wallet-topup.helper';

export async function getGiftCatalogItems(prisma: PrismaClient, tab?: string) {
  const assetBackedCount = await prisma.giftCatalogItem.count({
    where: {
      isActive: true,
      icon: { startsWith: 'assets/icons/gift_icon_gif/' },
    },
  });
  if (assetBackedCount < DEFAULT_GIFT_ITEMS.length) {
    // Retire legacy emoji seed gifts (keeping rows intact for historical GiftTransactions)
    // and ensure all 28 asset-backed gifts are active.
    await prisma.giftCatalogItem
      .updateMany({
        where: { NOT: { icon: { startsWith: 'assets/icons/gift_icon_gif/' } } },
        data: { isActive: false },
      })
      .catch(() => undefined);

    for (const item of DEFAULT_GIFT_ITEMS) {
      await prisma.giftCatalogItem
        .upsert({
          where: { tab_name: { tab: item.tab, name: item.name } },
          update: {
            icon: item.icon,
            price: item.price,
            minLevel: item.minLevel,
            levelBadge: 'levelBadge' in item ? (item.levelBadge ?? null) : null,
            sortOrder: item.sortOrder,
            isActive: true,
          },
          create: {
            ...item,
            isActive: true,
          },
        })
        .catch(() => undefined);
    }
  }

  return prisma.giftCatalogItem.findMany({
    where: {
      isActive: true,
      ...(tab ? { tab } : {}),
    },
    orderBy: [{ tab: 'asc' }, { sortOrder: 'asc' }],
  });
}

export async function executeSendGift(
  prisma: PrismaClient,
  input: SendGiftInput,
  realtimePublisher?: IRealtimePublisher,
) {
  const senderId = assertValidObjectId(input.senderId, 'senderId');
  const recipientId = assertValidObjectId(input.recipientId, 'recipientId');
  const giftId = assertValidObjectId(input.giftId, 'giftId');

  if (senderId === recipientId) {
    throw new BadRequestError('Cannot send gift to yourself');
  }
  await assertNotBlocked(prisma, senderId, recipientId, 'You cannot send gifts to this user.');

  // Retries on write conflicts (fast repeated gifts hit the same wallets).
  const result = await runTxWithRetry(prisma, async (tx) => {
    if (input.contextType === 'MEDIA_POST') {
      const postId = assertValidObjectId(input.contextId ?? '', 'postId');
      const post = await tx.mediaPost.findUnique({
        where: { id: postId },
        select: { authorId: true },
      });
      if (!post) throw new NotFoundError('Post not found');
      if (post.authorId !== recipientId) {
        throw new BadRequestError('The gift recipient must be the post author');
      }
    }

    if (input.contextType === 'CHAT' && input.contextId) {
      const conversationId = assertValidObjectId(input.contextId, 'conversationId');
      const conversation = await tx.conversation.findFirst({
        where: {
          id: conversationId,
          participantIds: { hasEvery: [senderId, recipientId] },
        },
        select: { id: true },
      });
      if (!conversation) throw new NotFoundError('Conversation not found');
    }

    const [gift, sender, recipient] = await Promise.all([
      tx.giftCatalogItem.findUnique({ where: { id: giftId } }),
      tx.user.findUnique({
        where: { id: senderId },
        include: { wallet: true },
      }),
      tx.user.findUnique({
        where: { id: recipientId },
        select: { id: true, name: true },
      }),
    ]);

    if (!gift || !gift.isActive) throw new NotFoundError('Gift item not found');
    if (!sender) throw new NotFoundError('Sender not found');
    if (!recipient) throw new NotFoundError('Recipient not found');

    if (gift.minLevel > 0 && sender.level < gift.minLevel) {
      throw new ForbiddenError(`Level ${gift.minLevel} required to send ${gift.name}`);
    }

    const totalCoins = gift.price * input.quantity;
    const senderDiamonds = sender.wallet?.diamonds ?? 0;
    if (senderDiamonds < totalCoins) {
      throw new BadRequestError('Insufficient diamond balance', ErrorCodes.INSUFFICIENT_BALANCE);
    }

    // Receiver gets 50% of the diamonds as beans; the other 50% goes to admin.
    const { hostBeans: beansEarned, adminShare } = splitHostAndAdminShare(
      totalCoins,
      EconomyConstants.GIFT_RECEIVER_SHARE_PERCENT,
    );

    const updatedSenderWallet = await tx.wallet.update({
      where: { userId: senderId },
      data: { diamonds: { decrement: totalCoins } },
    });

    const updatedRecipientWallet = await tx.wallet.upsert({
      where: { userId: recipientId },
      update: { beans: { increment: beansEarned } },
      create: { userId: recipientId, diamonds: 0, beans: beansEarned },
    });

    await tx.user.update({
      where: { id: senderId },
      data: {
        historicalConsumption: { increment: totalCoins },
      },
    });

    const giftTx = await tx.giftTransaction.create({
      data: {
        senderId,
        recipientId,
        giftId: gift.id,
        giftName: gift.name,
        giftIcon: gift.icon,
        quantity: input.quantity,
        unitPrice: gift.price,
        totalCoins,
        beansEarned,
        contextType: input.contextType,
        contextId: input.contextId,
      },
    });

    await tx.walletTransaction.createMany({
      data: [
        {
          userId: senderId,
          currency: 'DIAMONDS',
          type: 'GIFT_SENT',
          amount: -totalCoins,
          balanceAfter: updatedSenderWallet.diamonds,
          referenceId: giftTx.id,
          note: `Sent ${gift.name} x${input.quantity}`,
        },
        {
          userId: recipientId,
          currency: 'BEANS',
          type: 'GIFT_RECEIVED',
          amount: beansEarned,
          balanceAfter: updatedRecipientWallet.beans,
          referenceId: giftTx.id,
          note: `Received ${gift.name} x${input.quantity}`,
        },
      ],
    });

    await creditAdminShare(
      tx,
      adminShare,
      giftTx.id,
      `Admin 50% share from ${gift.name} x${input.quantity}`,
    );

    return {
      transactionId: giftTx.id,
      senderName: sender.name,
      senderAvatar: sender.avatarUrl ?? null,
      recipientName: recipient.name,
      giftId: gift.id,
      giftName: gift.name,
      giftIcon: gift.icon,
      quantity: input.quantity,
      totalCoins,
      beansEarned,
      diamonds: updatedSenderWallet.diamonds,
      beans: updatedSenderWallet.beans,
      recipientBeans: updatedRecipientWallet.beans,
      level: sender.level,
      levelUp: false,
    };
  });

  if (input.contextType === 'CHAT' || input.contextType === 'MEDIA_POST') {
    realtimePublisher?.emitToUser(recipientId, SocketEvents.WALLET_BALANCE_UPDATED, {
      beans: result.recipientBeans,
    });
  }

  if (
    input.contextType === 'LIVE_ROOM' &&
    input.contextId &&
    OBJECT_ID_REGEX.test(input.contextId)
  ) {
    const roomId = input.contextId;
    // Tell the room at once (animation, combo, PK score on every screen);
    // the slower totals follow right after.
    realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_GIFT_BROADCAST, {
      roomId,
      senderId,
      senderName: result.senderName,
      senderAvatar: result.senderAvatar,
      // Who got it (the host or a Live Now guest).
      recipientId,
      recipientName: result.recipientName,
      beansEarned: result.beansEarned,
      giftId: result.giftId,
      giftName: result.giftName,
      giftIcon: result.giftIcon,
      quantity: result.quantity,
      totalCoins: result.totalCoins,
    });

    const liveTotals = async () => {
      // What the receiver has got in this live so far (for their video tile).
      const recipientLiveBeans = await prisma.giftTransaction
        .aggregate({
          where: { contextType: 'LIVE_ROOM', contextId: roomId, recipientId },
          _sum: { beansEarned: true },
        })
        .then((r) => r._sum.beansEarned ?? 0)
        .catch(() => null);
      if (recipientLiveBeans !== null) {
        realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_GIFT_TOTALS, {
          roomId,
          recipientId,
          recipientLiveBeans,
        });
      }
    };

    const pkScore = async () => {
      const room = await prisma.liveRoom
        .findUnique({ where: { id: roomId }, select: { isPkActive: true, activePkId: true } })
        .catch(() => null);
      if (!room?.isPkActive || !room.activePkId) return;
      // PK score: the beans the receiver earned (the same beans that go to
      // their wallet) count for their side.
      const current = await prisma.pkBattle
        .findUnique({ where: { id: room.activePkId } })
        .catch(() => null);
      const toB = current?.hostBId === recipientId;
      // Points count only once the clock runs (not while "Ready 1 2 3").
      const updatedPk =
        current?.status === 'ACTIVE' && current.startedAt.getTime() <= Date.now()
          ? await prisma.pkBattle
              .update({
                where: { id: room.activePkId },
                data: toB
                  ? { hostBPoints: { increment: result.beansEarned } }
                  : { hostAPoints: { increment: result.beansEarned } },
              })
              .catch(() => null)
          : null;
      if (updatedPk) {
        realtimePublisher?.emitToRoom?.(`live:${roomId}`, SocketEvents.LIVE_PK_UPDATE, {
          roomId,
          isPkActive: true,
          pkBattle: {
            id: updatedPk.id,
            hostAId: updatedPk.hostAId,
            hostBId: updatedPk.hostBId,
            hostAPoints: updatedPk.hostAPoints,
            hostBPoints: updatedPk.hostBPoints,
            status: updatedPk.status,
            startedAt: updatedPk.startedAt.toISOString(),
            endsAt: updatedPk.endsAt.toISOString(),
            serverNow: new Date().toISOString(),
          },
        });
      }
    };

    await Promise.all([liveTotals(), pkScore()]);
  }

  return result;
}

export interface ResolvedWithdrawConfig {
  id: string;
  beansPerUnit: number;
  bdtPerUnit: number;
  minWithdrawBeans: number;
  presetAmounts: number[];
  updatedAt: string;
}

export const DEFAULT_WITHDRAW_PRESETS = [1000, 5000, 10000, 50000];

export async function getWithdrawConfig(prisma: PrismaClient): Promise<ResolvedWithdrawConfig> {
  const delegate = (
    prisma as unknown as {
      withdrawConfig?: {
        findUnique: PrismaClient['withdrawConfig']['findUnique'];
        create: PrismaClient['withdrawConfig']['create'];
      };
    }
  ).withdrawConfig;

  if (!delegate) {
    return {
      id: 'default',
      beansPerUnit: EconomyConstants.BEANS_PER_TEN_BDT,
      bdtPerUnit: EconomyConstants.BDT_PER_HUNDRED_BEANS,
      minWithdrawBeans: EconomyConstants.MIN_WITHDRAW_BEANS,
      presetAmounts: [...DEFAULT_WITHDRAW_PRESETS],
      updatedAt: new Date(0).toISOString(),
    };
  }

  let cfg = await delegate.findUnique({ where: { key: 'default' } });
  if (!cfg) {
    cfg = await delegate
      .create({
        data: {
          key: 'default',
          beansPerUnit: EconomyConstants.BEANS_PER_TEN_BDT,
          bdtPerUnit: EconomyConstants.BDT_PER_HUNDRED_BEANS,
          minWithdrawBeans: EconomyConstants.MIN_WITHDRAW_BEANS,
          presetAmounts: [...DEFAULT_WITHDRAW_PRESETS],
        },
      })
      .catch(async () => delegate.findUnique({ where: { key: 'default' } }));
  }

  if (!cfg) {
    return {
      id: 'default',
      beansPerUnit: EconomyConstants.BEANS_PER_TEN_BDT,
      bdtPerUnit: EconomyConstants.BDT_PER_HUNDRED_BEANS,
      minWithdrawBeans: EconomyConstants.MIN_WITHDRAW_BEANS,
      presetAmounts: [...DEFAULT_WITHDRAW_PRESETS],
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    id: cfg.id,
    beansPerUnit: cfg.beansPerUnit,
    bdtPerUnit: cfg.bdtPerUnit,
    minWithdrawBeans: cfg.minWithdrawBeans,
    presetAmounts: cfg.presetAmounts.length > 0 ? cfg.presetAmounts : [...DEFAULT_WITHDRAW_PRESETS],
    updatedAt: cfg.updatedAt.toISOString(),
  };
}

export async function createWithdrawOrderRecord(prisma: PrismaClient, input: CreateWithdrawInput) {
  const userId = assertValidObjectId(input.userId, 'userId');
  const cfg = await getWithdrawConfig(prisma);
  if (input.beansAmount < cfg.minWithdrawBeans) {
    throw new BadRequestError(`Minimum ${cfg.minWithdrawBeans} beans required`);
  }

  const bdtAmount = Number(((input.beansAmount / cfg.beansPerUnit) * cfg.bdtPerUnit).toFixed(2));

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      include: { wallet: true },
    });
    if (!user) throw new NotFoundError('User not found');

    const currentBeans = user.wallet?.beans ?? 0;
    if (currentBeans < input.beansAmount) {
      throw new BadRequestError('Insufficient beans balance', ErrorCodes.INSUFFICIENT_BALANCE);
    }

    const updatedWallet = await tx.wallet.update({
      where: { userId },
      data: { beans: { decrement: input.beansAmount } },
    });

    const withdrawReq = await tx.withdrawRequest.create({
      data: {
        userId,
        beansAmount: input.beansAmount,
        bdtAmount,
        method: input.method,
        accountNumber: input.accountNumber.trim(),
        status: 'pending',
      },
    });

    await tx.walletTransaction.create({
      data: {
        userId,
        currency: 'BEANS',
        type: 'WITHDRAW_HOLD',
        amount: -input.beansAmount,
        balanceAfter: updatedWallet.beans,
        referenceId: withdrawReq.id,
        note: `Withdraw ${input.beansAmount} beans via ${input.method}`,
      },
    });

    return {
      request: {
        id: withdrawReq.id,
        beansAmount: withdrawReq.beansAmount,
        bdtAmount: withdrawReq.bdtAmount,
        method: withdrawReq.method,
        accountNumber: withdrawReq.accountNumber,
        status: withdrawReq.status,
        createdAt: withdrawReq.createdAt.toISOString(),
      },
      diamonds: updatedWallet.diamonds,
      beans: updatedWallet.beans,
    };
  });
}

export async function listUserWithdrawRequests(
  prisma: PrismaClient,
  userId: string,
  page = 1,
  limit = 50,
) {
  const cleanUserId = assertValidObjectId(userId, 'userId');
  const safePage = Math.max(1, Number.isFinite(page) ? page : 1);
  const safeLimit = Math.min(100, Math.max(1, Number.isFinite(limit) ? limit : 50));

  const rows = await prisma.withdrawRequest.findMany({
    where: { userId: cleanUserId },
    orderBy: { createdAt: 'desc' },
    skip: (safePage - 1) * safeLimit,
    take: safeLimit,
  });

  return rows.map((row) => ({
    id: row.id,
    beansAmount: row.beansAmount,
    bdtAmount: row.bdtAmount,
    method: row.method,
    accountNumber: row.accountNumber,
    status: row.status,
    adminNote: row.adminNote,
    createdAt: row.createdAt.toISOString(),
    processedAt: row.processedAt?.toISOString() ?? null,
  }));
}

/** Beans a gift receiver earns for [totalCoins] diamonds (receiver share). */
export function giftBeansFor(totalCoins: number): number {
  return Math.floor(
    (totalCoins *
      EconomyConstants.GIFT_DIAMOND_TO_BEAN_RATIO *
      EconomyConstants.GIFT_RECEIVER_SHARE_PERCENT) /
      100,
  );
}
