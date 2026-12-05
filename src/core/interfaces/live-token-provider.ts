export type LiveRole = 'publisher' | 'subscriber';

export interface LiveTokenResult {
  provider: 'mock' | 'agora';
  appId: string;
  channelName: string;
  token: string;
  uid: number;
  expiresAt: string;
}

export interface ILiveTokenProvider {
  generateRtcToken(params: {
    channelName: string;
    uid: number;
    role: LiveRole;
    expirySeconds?: number;
  }): Promise<LiveTokenResult>;
}
