import crypto from 'node:crypto';
import { env } from '../config/env';
import { ILiveTokenProvider, LiveRole, LiveTokenResult } from '../interfaces/live-token-provider';

export class MockLiveTokenProvider implements ILiveTokenProvider {
  async generateRtcToken(params: {
    channelName: string;
    uid: number;
    role: LiveRole;
    expirySeconds?: number;
  }): Promise<LiveTokenResult> {
    const ttl = params.expirySeconds ?? env.AGORA_TOKEN_EXPIRY_SECONDS;
    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
    const digest = crypto
      .createHash('sha256')
      .update(`${params.channelName}:${params.uid}:${params.role}:${expiresAt}`)
      .digest('hex')
      .slice(0, 24);

    return {
      provider: 'mock',
      appId: 'mock-agora-app-id',
      channelName: params.channelName,
      token: `mock_rtc_${digest}`,
      uid: params.uid,
      expiresAt,
    };
  }
}
