export interface WalletBonusInbox {
  items: {
    id: string;
    diamonds: number;
    beans: number;
    createdAt: Date;
    readAt: Date | null;
  }[];
  unread: number;
  nextCursor: string | null;
}

export interface WalletBalanceEntity {
  diamonds: number;
  beans: number;
  level: number;
  vipTier: string | null;
}

export interface CreateTopUpOrderInput {
  userId: string;
  packageId: string;
  method: 'bKash' | 'Nagad';
  accountNumber: string;
  gatewayTxnId?: string;
}

export interface SendGiftInput {
  senderId: string;
  giftId: string;
  quantity: number;
  recipientId: string;
  contextType: 'LIVE_ROOM' | 'MEDIA_POST' | 'CHAT';
  contextId?: string;
}

export interface CreateWithdrawInput {
  userId: string;
  beansAmount: number;
  method: 'bKash' | 'Nagad';
  accountNumber: string;
}
