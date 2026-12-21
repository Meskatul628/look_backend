import { Request, Response } from 'express';
import { sendSuccess } from '@core/utils/api-response';
import { AuthService } from '../../domain/services/auth.service';

export class AuthController {
  constructor(private readonly authService: AuthService) {}

  register = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.register(req.body);
    sendSuccess(res, data, 'OTP sent for account verification', 201);
  };

  verifySignUpOtp = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.verifySignUpOtp(req.body.phone, req.body.otp);
    sendSuccess(res, data, 'Account verified');
  };

  resendSignUpOtp = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.resendSignUpOtp(req.body.phone);
    sendSuccess(res, data, 'OTP resent');
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.loginWithEmail(req.body.email, req.body.password);
    sendSuccess(res, data, 'Login successful');
  };

  googleLogin = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.loginWithGoogle(req.body.idToken, req.body.profile);
    sendSuccess(res, data, 'Google login successful');
  };

  guestLogin = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.loginAsGuest(req.body.deviceId);
    sendSuccess(res, data, 'Guest session created');
  };

  refreshToken = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.refreshTokens(req.body.refreshToken);
    sendSuccess(res, data, 'Token refreshed');
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.logout(req.user!.sub, req.body.refreshToken);
    sendSuccess(res, data, 'Logged out');
  };

  forgotPassword = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.sendForgotPasswordOtp(req.body.email);
    sendSuccess(res, data, 'Reset code sent');
  };

  verifyForgotOtp = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.verifyForgotPasswordOtp(req.body.email, req.body.otp);
    sendSuccess(res, data, 'Reset code verified');
  };

  resendForgotOtp = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.resendForgotPasswordOtp(req.body.email);
    sendSuccess(res, data, 'Reset code resent');
  };

  resetPassword = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.resetPassword(
      req.body.email,
      req.body.resetToken,
      req.body.newPassword,
    );
    sendSuccess(res, data, 'Password reset successful');
  };
}
