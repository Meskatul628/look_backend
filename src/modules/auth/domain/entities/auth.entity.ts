export interface AuthTokensEntity {
  accessToken: string;
  refreshToken: string;
}

export interface AuthUserEntity {
  id: string;
  displayId: string;
  name: string;
  username: string;
  email: string | null;
  phone: string | null;
  role: string;
  avatarUrl: string | null;
  country: string;
  countryFlag: string;
  level: number;
  isVip: boolean;
  vipTier: string | null;
  diamonds: number;
  beans: number;
  followersCount: number;
  followingCount: number;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  phone: string;
  country: string;
  countryFlag?: string;
  gender: 'Male' | 'Female' | 'Other';
  dateOfBirth: string;
  referralCode?: string;
}

export type GoogleProfileInput = Omit<RegisterInput, 'email' | 'password'>;
export type GoogleLoginResult = AuthSessionResult | { profileRequired: true; name: string };

export interface RegisterResult {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  gender: string;
  dateOfBirth: string;
  country: string;
  otpExpiresIn: number;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  user: AuthUserEntity;
}
