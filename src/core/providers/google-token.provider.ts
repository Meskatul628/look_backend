import { env } from '../config/env';
import { UnauthorizedError } from '../errors/app-error';
import { GoogleUserClaims, IGoogleTokenVerifier } from '../interfaces/google-token-verifier';

interface GoogleTokenInfoResponse {
  sub?: string;
  hd?: string;
  aud?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
}

/**
 * Verifies Google Sign-In ID tokens via Google OAuth2 tokeninfo endpoint.
 */
export class GoogleTokenInfoProvider implements IGoogleTokenVerifier {
  async verifyIdToken(idToken: string): Promise<GoogleUserClaims> {
    if (!env.GOOGLE_CLIENT_ID) throw new UnauthorizedError('Google Sign-In is not configured.');
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    } catch {
      throw new UnauthorizedError('Unable to verify Google token right now.');
    }

    if (!res.ok) {
      throw new UnauthorizedError('Invalid or expired Google ID token.');
    }

    const payload = (await res.json()) as GoogleTokenInfoResponse;
    const isVerified = payload.email_verified === true || payload.email_verified === 'true';
    if (!payload.sub || !payload.email || !isVerified) {
      throw new UnauthorizedError('Google account email is not verified.');
    }

    if (env.GOOGLE_CLIENT_ID && payload.aud !== env.GOOGLE_CLIENT_ID) {
      throw new UnauthorizedError('Google token audience mismatch.');
    }

    return {
      googleId: payload.sub,
      hostedDomain: payload.hd,
      email: payload.email.trim().toLowerCase(),
      name: payload.name?.trim() || payload.email.split('@')[0] || 'Tuki User',
      avatarUrl: payload.picture?.trim() || null,
    };
  }
}
