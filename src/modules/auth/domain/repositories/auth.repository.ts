import {
  AuthSessionResult,
  AuthTokensEntity,
  GoogleLoginResult,
  GoogleProfileInput,
  RegisterInput,
  RegisterResult,
} from '../entities/auth.entity';

export interface IAuthRepository {
  register(input: RegisterInput): Promise<RegisterResult>;
  verifySignUpOtp(phone: string, otp: string): Promise<AuthSessionResult>;
  resendSignUpOtp(phone: string): Promise<{ sent: boolean; retryAfter: number }>;
  loginWithEmail(email: string, password: string): Promise<AuthSessionResult>;
  loginWithGoogle(idToken: string, profile?: GoogleProfileInput): Promise<GoogleLoginResult>;
  loginAsGuest(deviceId?: string): Promise<AuthSessionResult>;
  refreshTokens(refreshToken: string): Promise<AuthTokensEntity>;
  logout(userId: string, refreshToken: string): Promise<{ loggedOut: boolean }>;
  sendForgotPasswordOtp(email: string): Promise<{ isSent: boolean; email: string }>;
  verifyForgotPasswordOtp(
    email: string,
    otp: string,
  ): Promise<{ isValid: boolean; resetToken: string; email: string }>;
  resendForgotPasswordOtp(email: string): Promise<{ sent: boolean; retryAfter: number }>;
  resetPassword(
    email: string,
    resetToken: string,
    newPassword: string,
  ): Promise<{ isSuccess: boolean; message: string }>;
}
