import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    API_PREFIX: z.string().default('/api/v1'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 chars'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 chars'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('30d'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('90d'),
    CORS_ORIGIN: z.string().default('*'),
    PUBLIC_BASE_URL: z.string().default('http://localhost:4000'),
    LIVE_PROVIDER: z.enum(['mock', 'agora']).default('mock'),
    AGORA_APP_ID: z.string().default(''),
    AGORA_APP_CERTIFICATE: z.string().default(''),
    AGORA_TOKEN_EXPIRY_SECONDS: z.coerce.number().int().positive().default(3600),
    GOOGLE_CLIENT_ID: z.string().default(''),
    OTP_PROVIDER: z.enum(['console', 'smtp']).default('console'),
    SMTP_HOST: z.string().default('smtp.gmail.com'),
    SMTP_PORT: z.coerce.number().int().positive().default(465),
    EMAIL_USER: z.string().default(''),
    EMAIL_PASS: z.string().default(''),
    SUPPORT_EMAIL: z.string().email().default('Lookstreamlive@gmail.com'),
    STORAGE_PROVIDER: z.enum(['local', 's3', 'cloudinary']).default('local'),
    UPLOAD_DIR: z.string().default('./uploads'),
    S3_BUCKET: z.string().default(''),
    S3_REGION: z.string().default('us-east-1'),
    S3_ENDPOINT: z.string().default(''),
    S3_ACCESS_KEY_ID: z.string().default(''),
    S3_SECRET_ACCESS_KEY: z.string().default(''),
    S3_PUBLIC_BASE_URL: z.string().default(''),
    CLOUDINARY_CLOUD_NAME: z.string().default(''),
    CLOUDINARY_API_KEY: z.string().default(''),
    CLOUDINARY_API_SECRET: z.string().default(''),
    CLOUDINARY_FOLDER: z.string().default('tuki'),
    REDIS_URL: z.string().default(''),
    QUEUE_ENABLED: z.coerce.boolean().default(false),
    SENTRY_DSN: z.string().default(''),
    METRICS_ENABLED: z.coerce.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'production') return;

    if (data.JWT_ACCESS_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_SECRET'],
        message: 'JWT_ACCESS_SECRET must be at least 32 characters in production',
      });
    }
    if (data.JWT_REFRESH_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must be at least 32 characters in production',
      });
    }
    if (data.STORAGE_PROVIDER === 's3') {
      for (const field of ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const) {
        if (!data[field].trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field],
            message: `${field} is required in production when STORAGE_PROVIDER=s3`,
          });
        }
      }
    }
    if (data.STORAGE_PROVIDER === 'cloudinary') {
      for (const field of [
        'CLOUDINARY_CLOUD_NAME',
        'CLOUDINARY_API_KEY',
        'CLOUDINARY_API_SECRET',
      ] as const) {
        if (!data[field].trim()) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field],
            message: `${field} is required in production when STORAGE_PROVIDER=cloudinary`,
          });
        }
      }
    }
    if (data.LIVE_PROVIDER === 'agora') {
      if (!data.AGORA_APP_ID.trim() || !data.AGORA_APP_CERTIFICATE.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['AGORA_APP_ID'],
          message: 'AGORA_APP_ID and AGORA_APP_CERTIFICATE are required when LIVE_PROVIDER=agora',
        });
      }
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export type AppEnv = typeof env;
