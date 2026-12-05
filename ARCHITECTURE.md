# Backend Architecture Blueprint (Clean Architecture)

## 1. Architectural Principles

This backend mirrors the Clean Architecture of [`../App/lib`](../App/lib) (`domain`, `data`, `presentation`, `core`) using **Node.js + TypeScript + Express + Prisma + MongoDB**:

1. **Strict Dependency Rule:**
   `presentation` -> `domain` <- `data`
   - `domain/` contains pure business entities, repository interfaces (ports), and use cases. It has **zero** imports from `express`, `prisma`, `socket.io`, or `agora-token`.
   - `data/` implements domain repository interfaces using Prisma (`@prisma/client`), external SDKs (Agora, email/SMS, storage), and mappers.
   - `presentation/` handles HTTP routes, Zod request validation, auth middleware, thin controllers, and Socket.IO event handlers.
   - `core/` holds cross-cutting infrastructure: env config, errors, logger, DI composition, security middleware, database client, and shared types.

2. **Atomic Financial Integrity:**
   - Every operation touching **Diamonds** or **Beans** (top-up completion, gift sending, 1-on-1 call billing, withdrawal request, referral bonus) MUST run inside `prisma.$transaction(...)` with an immutable `WalletTransaction` ledger entry.
   - **Important MongoDB Requirement:** Prisma `$transaction` on MongoDB requires a **Replica Set** (MongoDB Atlas provides this out of the box; local Docker/dev MongoDB must be started with `--replSet rs0`).

3. **Deferred Agora Integration (Port & Adapter Pattern):**
   - Because client Agora keys (`AGORA_APP_ID`, `AGORA_APP_CERTIFICATE`) will be supplied later, live token generation is abstracted behind `ILiveTokenProvider` in `core/interfaces/live-token-provider.ts`.
   - When `LIVE_PROVIDER=mock` (or Agora env vars are missing), `MockLiveTokenProvider` returns a deterministic dev token so room lifecycle, PK, multi-guest, comments, and gifts can be developed and tested end-to-end.
   - When client provides keys, setting `LIVE_PROVIDER=agora` activates `AgoraLiveTokenProvider` (`RtcTokenBuilder` from `agora-token`) with zero changes to use cases or controllers.

---

## 2. Target Directory Structure

```text
Backend/
├── prisma/
│   ├── schema/                     # Multi-file feature schemas (base, auth_user, social, wallet_topup, withdraw_reseller, gift_level, live, media, message_offer, referral_support)
│   ├── seeds/                      # Feature seeders (level, gift, topup, offer)
│   └── seed.ts                     # Orchestrates all feature seeders
├── src/
│   ├── core/
│   │   ├── config/
│   │   │   └── env.ts              # Zod-validated environment variables (fail-fast on boot)
│   │   ├── constants/
│   │   │   ├── error-codes.ts      # Standardized API error codes
│   │   │   └── economy.ts          # Coin/Bean conversion rates (100 Beans = 10 BDT), min withdraw
│   │   ├── database/
│   │   │   └── prisma.ts           # Singleton PrismaClient + graceful disconnect
│   │   ├── di/
│   │   │   └── container.ts        # Composition root wiring repositories, usecases, controllers
│   │   ├── errors/
│   │   │   ├── app-error.ts        # BadRequestError, UnauthorizedError, ForbiddenError, NotFoundError, ConflictError
│   │   │   └── error-handler.ts    # Global Express error middleware (handles Zod, Prisma, AppError)
│   │   ├── interfaces/
│   │   │   ├── live-token-provider.ts
│   │   │   ├── otp-sender.ts
│   │   │   └── storage-provider.ts
│   │   ├── logger/
│   │   │   └── logger.ts           # Pino structured logger (redacts passwords/tokens)
│   │   ├── middleware/
│   │   │   ├── auth.middleware.ts  # Verifies Bearer JWT, attaches req.user
│   │   │   ├── rate-limit.middleware.ts
│   │   │   ├── request-id.middleware.ts
│   │   │   └── validate.middleware.ts # Zod body/query/params validator
│   │   ├── providers/
│   │   │   ├── agora-token.provider.ts
│   │   │   ├── mock-token.provider.ts
│   │   │   ├── console-otp.provider.ts
│   │   │   └── local-storage.provider.ts
│   │   ├── socket/
│   │   │   ├── socket-server.ts    # Socket.IO setup + JWT handshake auth
│   │   │   └── socket-events.ts    # Typed event names
│   │   └── utils/
│   │       ├── api-response.ts     # Standardized { success, message, data, meta } helpers
│   │       ├── async-handler.ts
│   │       ├── crypto.ts           # bcrypt/argon2, SHA-256 refresh/OTP hashing, displayId generator
│   │       └── jwt.ts              # Access (15m) & Refresh (30d) sign/verify
│   │
│   ├── modules/                    # Mirrors App/lib/features/*
│   │   ├── auth/                   # sign_in, sign_up, otp_sign_up, forgot_password, otp_forgot_password, set_password, guest
│   │   ├── user/                   # profile, edit_profile, follow/followers, block, report
│   │   ├── discover/               # home_discover (regions, tabs: All/Party/PK/Following, search)
│   │   ├── live/                   # live broadcast, viewer, Agora token, PK, multi-guest, comments
│   │   ├── wallet/                 # balance, top_up packages/orders/history, withdraw, gifts, levels
│   │   ├── media/                  # media posts, gallery, likes, comments
│   │   ├── message/                # 1-to-1 conversations, chat messages, offers & promotions
│   │   ├── ranking/                # weekly & monthly Top 15 leaderboard
│   │   ├── invitation/             # my_invaitation referral code & rewards
│   │   ├── reseller/               # resaller NID application & status
│   │   └── support/                # setting customer service tickets, terms/about metadata
│   │
│   ├── app.ts                      # Express middlewares, /health, /api/v1 routes, 404 & error handler
│   └── server.ts                   # Boots DB, HTTP server, Socket.IO, SIGTERM/SIGINT shutdown
│
├── uploads/                        # Local dev upload directory (gitignored; swap to S3/R2 in prod)
├── .env.example
├── .gitignore
├── package.json
└── tsconfig.json
```

### Inside Each Module (`src/modules/<name>/`)

```text
<module>/
├── domain/
│   ├── entities/<name>.entity.ts
│   ├── repositories/<name>.repository.ts
│   └── usecases/<action>.usecase.ts
├── data/
│   ├── mappers/<name>.mapper.ts
│   └── repositories/prisma-<name>.repository.ts
└── presentation/
    ├── controllers/<name>.controller.ts
    ├── validators/<name>.validator.ts
    ├── routes/<name>.routes.ts
    └── sockets/<name>.socket.ts    # Only for real-time modules (live, message)
```

---

## 3. Production & Security Standards

| Area | Implementation Rule |
| :--- | :--- |
| **Authentication** | Short-lived JWT Access Token (`15m`) + rotating Refresh Token (`30d`). Refresh tokens are stored as SHA-256 hashes in MongoDB (`RefreshToken`) with revocation on logout/reuse detection. |
| **Passwords & OTP** | Passwords hashed with `bcryptjs` (cost `12`) or `argon2`. 4-digit OTPs (matching Flutter `OtpPinInput`) are hashed before DB storage, expire in `5m`, and lock after `5` failed attempts. |
| **Validation** | Every route validates `body`, `query`, and `params` with `zod` before reaching controllers. Unknown fields are stripped. |
| **Rate Limiting** | Global API limiter + strict limiters on `/auth/login`, `/auth/register`, `/auth/otp/*`, and `/wallet/*`. |
| **Wallet & Gifts** | Client never sends coin prices or balances. Server reads package/gift price from DB (`TopUpPackage` / `GiftCatalogItem`), verifies balance inside `prisma.$transaction`, deducts Diamonds, credits Host Beans, updates `historicalTopup` / `historicalConsumption` for Level calculation, and inserts `WalletTransaction`. |
| **File Uploads** | Profile avatars, covers, media posts, and Reseller NID/selfie photos use `IStorageProvider` (local disk in dev, S3/Cloudflare R2 in prod) with MIME-type & file-size limits (`10MB` images, `50MB` video). |
| **Error Format** | Unified JSON error envelope for `DioClient` + `AuthInterceptor` in Flutter: |

```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_BALANCE",
    "message": "Not enough diamonds to send this gift.",
    "details": null
  },
  "requestId": "req_01J..."
}
```

### Standardized Success Envelope

```json
{
  "success": true,
  "message": "OK",
  "data": {},
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 42
  }
}
```

---

## 4. Environment Variables (`.env.example`)

```env
NODE_ENV=development
PORT=4000
API_PREFIX=/api/v1

# MongoDB (Replica Set required for Prisma $transaction)
DATABASE_URL="mongodb+srv://user:pass@cluster.mongodb.net/tuki?retryWrites=true&w=majority"

# JWT Secrets (min 32 chars in production)
JWT_ACCESS_SECRET="replace-with-strong-32+-char-access-secret"
JWT_REFRESH_SECRET="replace-with-strong-32+-char-refresh-secret"
JWT_ACCESS_EXPIRES_IN="15m"
JWT_REFRESH_EXPIRES_IN="30d"

# CORS & App URL
CORS_ORIGIN="*"
PUBLIC_BASE_URL="http://localhost:4000"

# Live Streaming (Agora - deferred until client provides keys)
LIVE_PROVIDER="mock" # mock | agora
AGORA_APP_ID=""
AGORA_APP_CERTIFICATE=""
AGORA_TOKEN_EXPIRY_SECONDS=3600

# OTP Provider (console in dev; smtp in prod)
OTP_PROVIDER="smtp"
SMTP_HOST="smtp.gmail.com"
SMTP_PORT=465
EMAIL_USER=""
EMAIL_PASS=""

# Storage (local in dev; s3/r2 in prod)
STORAGE_PROVIDER="local"
UPLOAD_DIR="./uploads"
```

---

## 5. Flutter App Integration Alignment

Based on [`../App/lib/core`](../App/lib/core):
- **Base URL:** Update `ApiEndpoints.baseUrl` in `App/lib/core/constants/api_endpoints.dart` to use environment-configurable local/prod URL (`http://127.0.0.1:4000/api/v1` on iOS Simulator, `http://10.0.2.2:4000/api/v1` on Android Emulator, `https://api.tuki.app/v1` in production).
- **Auth Token Flow:** `AuthInterceptor` (`App/lib/core/network/api_interceptors.dart`) sends `Authorization: Bearer <token>`. On `401`, upgrade it to attempt `/auth/refresh-token` once using `StorageKeys.refreshToken` before clearing tokens and redirecting to `RouteNames.signInPage`.
- **Clean Architecture Parity:** Every Flutter feature's `RemoteDataSourceImpl` (currently `UnimplementedError()` or `Future.delayed(...)`) will be connected cleanly to `DioClient` without breaking existing UI widgets or `BLoC` states.
