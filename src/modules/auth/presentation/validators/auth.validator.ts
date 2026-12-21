import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.string().trim().email(),
  password: z.string().min(6).max(128),
  phone: z.string().trim().min(8).max(24),
  country: z.string().trim().min(2),
  countryFlag: z.string().optional(),
  gender: z.enum(['Male', 'Female', 'Other']),
  dateOfBirth: z.string().min(4),
  referralCode: z.string().trim().optional(),
});

export const verifyPhoneOtpSchema = z.object({
  phone: z.string().trim().min(8),
  otp: z.string().trim().length(4),
});

export const resendPhoneOtpSchema = z.object({
  phone: z.string().trim().min(8),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const googleLoginSchema = z.object({
  idToken: z.string().min(10),
  profile: registerSchema.omit({ email: true, password: true }).strict().optional(),
});

export const guestLoginSchema = z.object({
  deviceId: z.string().optional(),
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(10),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email(),
});

export const verifyForgotOtpSchema = z.object({
  email: z.string().trim().email(),
  otp: z.string().trim().length(4),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email(),
  resetToken: z.string().min(10),
  newPassword: z.string().min(6).max(128),
});
