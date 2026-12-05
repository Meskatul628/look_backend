import { Router } from 'express';
import { authMiddleware } from '@core/middleware/auth.middleware';
import { authRateLimiter } from '@core/middleware/rate-limit.middleware';
import { validateRequest } from '@core/middleware/validate.middleware';
import { asyncHandler } from '@core/utils/async-handler';
import { AuthController } from '../controllers/auth.controller';
import {
  forgotPasswordSchema,
  googleLoginSchema,
  guestLoginSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  resendPhoneOtpSchema,
  resetPasswordSchema,
  verifyForgotOtpSchema,
  verifyPhoneOtpSchema,
} from '../validators/auth.validator';

export function createAuthRoutes(controller: AuthController): Router {
  const router = Router();
  router.use(authRateLimiter);

  router.post(
    '/register',
    validateRequest({ body: registerSchema }),
    asyncHandler(controller.register),
  );
  router.post(
    '/otp/verify',
    validateRequest({ body: verifyPhoneOtpSchema }),
    asyncHandler(controller.verifySignUpOtp),
  );
  router.post(
    '/otp/resend',
    validateRequest({ body: resendPhoneOtpSchema }),
    asyncHandler(controller.resendSignUpOtp),
  );
  router.post('/login', validateRequest({ body: loginSchema }), asyncHandler(controller.login));
  router.post(
    '/google',
    validateRequest({ body: googleLoginSchema }),
    asyncHandler(controller.googleLogin),
  );
  router.post(
    '/guest-login',
    validateRequest({ body: guestLoginSchema }),
    asyncHandler(controller.guestLogin),
  );
  router.post(
    '/refresh-token',
    validateRequest({ body: refreshTokenSchema }),
    asyncHandler(controller.refreshToken),
  );
  router.post(
    '/logout',
    authMiddleware,
    validateRequest({ body: refreshTokenSchema }),
    asyncHandler(controller.logout),
  );

  router.post(
    '/forgot-password',
    validateRequest({ body: forgotPasswordSchema }),
    asyncHandler(controller.forgotPassword),
  );
  router.post(
    '/forgot-password/verify-otp',
    validateRequest({ body: verifyForgotOtpSchema }),
    asyncHandler(controller.verifyForgotOtp),
  );
  router.post(
    '/forgot-password/resend-otp',
    validateRequest({ body: forgotPasswordSchema }),
    asyncHandler(controller.resendForgotOtp),
  );
  router.post(
    '/forgot-password/reset',
    validateRequest({ body: resetPasswordSchema }),
    asyncHandler(controller.resetPassword),
  );

  return router;
}
