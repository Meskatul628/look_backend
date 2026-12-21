import { GoogleProfileInput, RegisterInput } from '../entities/auth.entity';
import { IAuthRepository } from '../repositories/auth.repository';

export class AuthService {
  constructor(private readonly authRepo: IAuthRepository) {}

  register(input: RegisterInput) {
    return this.authRepo.register(input);
  }

  verifySignUpOtp(phone: string, otp: string) {
    return this.authRepo.verifySignUpOtp(phone, otp);
  }

  resendSignUpOtp(phone: string) {
    return this.authRepo.resendSignUpOtp(phone);
  }

  loginWithEmail(email: string, password: string) {
    return this.authRepo.loginWithEmail(email, password);
  }

  loginWithGoogle(idToken: string, profile?: GoogleProfileInput) {
    return this.authRepo.loginWithGoogle(idToken, profile);
  }

  loginAsGuest(deviceId?: string) {
    return this.authRepo.loginAsGuest(deviceId);
  }

  refreshTokens(refreshToken: string) {
    return this.authRepo.refreshTokens(refreshToken);
  }

  logout(userId: string, refreshToken: string) {
    return this.authRepo.logout(userId, refreshToken);
  }

  sendForgotPasswordOtp(email: string) {
    return this.authRepo.sendForgotPasswordOtp(email);
  }

  verifyForgotPasswordOtp(email: string, otp: string) {
    return this.authRepo.verifyForgotPasswordOtp(email, otp);
  }

  resendForgotPasswordOtp(email: string) {
    return this.authRepo.resendForgotPasswordOtp(email);
  }

  resetPassword(email: string, resetToken: string, newPassword: string) {
    return this.authRepo.resetPassword(email, resetToken, newPassword);
  }
}
