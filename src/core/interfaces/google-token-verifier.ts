export interface GoogleUserClaims {
  googleId: string;
  email: string;
  name: string;
  avatarUrl: string | null;
}

export interface IGoogleTokenVerifier {
  verifyIdToken(idToken: string): Promise<GoogleUserClaims>;
}
