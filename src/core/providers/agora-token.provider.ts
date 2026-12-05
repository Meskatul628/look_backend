import { env } from '../config/env';
import { AppError } from '../errors/app-error';
import { ILiveTokenProvider, LiveRole, LiveTokenResult } from '../interfaces/live-token-provider';

/**
 * Agora RTC token adapter.
 * Activated once client supplies AGORA_APP_ID and AGORA_APP_CERTIFICATE and `agora-token` is installed.
 */
export class AgoraLiveTokenProvider implements ILiveTokenProvider {
  async generateRtcToken(params: {
    channelName: string;
    uid: number;
    role: LiveRole;
    expirySeconds?: number;
  }): Promise<LiveTokenResult> {
    if (!env.AGORA_APP_ID || !env.AGORA_APP_CERTIFICATE) {
      throw new AppError(
        'Agora credentials (AGORA_APP_ID / AGORA_APP_CERTIFICATE) are not configured yet.',
        503,
      );
    }

    // Dynamic load avoids compile-time coupling before `agora-token` is installed.
    let agoraTokenPkg: {
      RtcTokenBuilder: {
        buildTokenWithUid: (
          appId: string,
          appCertificate: string,
          channelName: string,
          uid: number,
          role: number,
          tokenExpire: number,
          privilegeExpire: number,
        ) => string;
      };
      RtcRole: { PUBLISHER: number; SUBSCRIBER: number };
    };

    try {
      const moduleName = 'agora-token';
      agoraTokenPkg = await import(moduleName);
    } catch {
      throw new AppError(
        'Package "agora-token" is not installed yet. Run: npm install agora-token',
        503,
      );
    }

    const ttl = params.expirySeconds ?? env.AGORA_TOKEN_EXPIRY_SECONDS;
    const nowSeconds = Math.floor(Date.now() / 1000);
    const privilegeExpire = nowSeconds + ttl;
    const rtcRole =
      params.role === 'publisher'
        ? agoraTokenPkg.RtcRole.PUBLISHER
        : agoraTokenPkg.RtcRole.SUBSCRIBER;

    const token = agoraTokenPkg.RtcTokenBuilder.buildTokenWithUid(
      env.AGORA_APP_ID,
      env.AGORA_APP_CERTIFICATE,
      params.channelName,
      params.uid,
      rtcRole,
      ttl,
      privilegeExpire,
    );

    return {
      provider: 'agora',
      appId: env.AGORA_APP_ID,
      channelName: params.channelName,
      token,
      uid: params.uid,
      expiresAt: new Date(privilegeExpire * 1000).toISOString(),
    };
  }
}
