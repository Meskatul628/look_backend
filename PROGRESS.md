# Implementation & Integration Progress

> Update this checklist after completing each module. Work **one module at a time**:
> **Backend Build -> Backend Test -> Flutter App Integration -> User Device Test**.

---

## Phase 0 — Backend Foundation & Clean Architecture Setup
- [x] Initialize Node.js + TypeScript + Express project in `Backend/` (`package.json`, `tsconfig.json`)
- [x] Configure Zod env validation (`src/core/config/env.ts`), `.env.example`, and `.env`
- [x] Setup multi-file Prisma + MongoDB Replica Set schema (`prisma/schema/*.prisma`, `src/core/database/prisma.ts`)
- [x] Implement `core/` infrastructure: `AppError` & global error handler, `Pino` logger, `asyncHandler`, `apiResponse`, rate limiters, JWT & crypto helpers, `DI container`, `IStorageProvider` (local), `ILiveTokenProvider` (`MockLiveTokenProvider` + ready `AgoraLiveTokenProvider` stub)
- [x] Setup Socket.IO server with JWT handshake authentication
- [x] Create modular feature seeders (`prisma/seeds/*.seed.ts` + `prisma/seed.ts` for LevelRules Lv0..Lv20, GiftCatalog, TopUpPackages, Offers)
- [x] Verify `prisma validate`, `prisma generate`, TypeScript build, and `/health` + `/api/v1` endpoints
- [x] Configure real MongoDB Atlas `DATABASE_URL` and Gmail SMTP (`OTP_PROVIDER=smtp`) in `.env` and run `npm run prisma:push && npm run prisma:seed`

---

## Phase 1 — Auth & OTP (`sign_in`, `sign_up`, `otp_*`, `forgot_password`, `set_password`)
### Backend (`src/modules/auth/`)
- [x] `register`, `otp/verify`, `otp/resend` (4-digit hashed OTP + TTL + Gmail SMTP + atomic 500 Diamond referral bonus)
- [x] `login`, `refresh-token` (token rotation + reuse protection), `logout` (`google`, `guest-login` pending)
- [x] `forgot-password`, `forgot-password/verify-otp`, `forgot-password/resend-otp`, `forgot-password/reset`
- [x] Test SignUp, OTP, Login, Refresh Token, Logout, and Forgot Password end-to-end against MongoDB Atlas
### Flutter Integration (`App/lib/features/*`)
- [x] Configure base URL & refresh-token retry in `DioClient` & `AuthInterceptor`
- [x] Wire `sign_in`, `sign_up`, and `otp_sign_up` datasources, repositories, usecases, BLoCs, and `SharedPrefService` session persistence
- [x] Wire `forgot_password`, `otp_forgot_password`, `set_password_forgot_password` datasources & BLoCs

---

## Phase 2 — User Profile, Follow Graph & Settings (`profile`, `edit_profile`, `setting`)
### Backend (`src/modules/user/`, `src/modules/support/`)
- [ ] `GET /user/profile`, `PUT /user/profile/update` (with avatar/cover upload), `GET /users/:userId/profile`
- [ ] `POST /users/:userId/follow`, `GET /users/:userId/following`, `GET /users/:userId/followers` (search + live counts)
- [ ] `PUT /user/change-password`, Block/Unblock, Report user, Support tickets (`POST /support/tickets`)
### Flutter Integration
- [ ] Replace static `'Tuki User'` & `FollowListStore` mocks with real API calls
- [ ] Wire `edit_profile`, `FollowListPage`, `ChangePasswordPage`, `BlockListPage`, `CustomerServicePage`, `UserReportBlockSheet`, and `Log Out` token clearing

---

## Phase 3 — Discover, Level, Ranking & Invitation (`home_discover`, `my_level`, `ranking`, `my_invaitation`)
### Backend (`src/modules/discover/`, `src/modules/ranking/`, `src/modules/invitation/`)
- [ ] `GET /hosts/discover` (region filter, `All`/`Party`/`PK`/`Following` tabs, search)
- [ ] `GET /levels/me` (auto-calculated from `max(historicalTopup, historicalConsumption)` using `LevelRule` Lv0..Lv20)
- [ ] `GET /ranking?period=weekly|monthly` (Top 15 aggregation from `GiftTransaction`)
- [ ] `GET /invitation/me` + referral bonus credit on verified sign-up
### Flutter Integration
- [ ] Connect `HomePage` tabs, region filter, and search icon to `/hosts/discover`
- [ ] Connect `MyLevelPage`, `RankingPage`, and `MyInvaitationPage` to live endpoints

---

## Phase 4 — Wallet, Top-Up, Withdraw, Gifts & Reseller (`top_up`, `withdraw`, `gift`, `resaller`)
### Backend (`src/modules/wallet/`, `src/modules/reseller/`)
- [ ] `GET /wallet/balance`, `GET /wallet/packages`
- [ ] `POST /topup/orders`, `GET /topup/orders`, `GET /topup/orders/:orderId`, `POST /wallet/verify-purchase` (atomic `$transaction` credit + step 1..3 status)
- [ ] `GET /gifts/catalog`, `POST /gifts/send` (atomic Diamond debit + Host Bean credit + Level XP update)
- [ ] `POST /withdraw/requests` (atomic Bean hold, min `100`, rate `100 Beans = 10 BDT`)
- [ ] `POST /reseller/apply` (multipart upload for selfie + NID front/back) & `GET /reseller/application/me`
### Flutter Integration
- [ ] Replace `TopUpHistoryStore` in-memory store with `/topup/orders` & `/wallet/*`
- [ ] Wire `AppGiftModal` to `/gifts/catalog` & `/gifts/send`
- [ ] Wire `WithdrawPage` & `ResallerPage` to backend endpoints

---

## Phase 5 — Media Feed (`media`)
### Backend (`src/modules/media/`)
- [x] `GET /media/posts`, `POST /media/posts` (multi-image/video upload), `DELETE /media/posts/:postId`
- [x] `POST /media/posts/:postId/like`, `GET /media/posts/:postId/comments`, `POST /media/posts/:postId/comments`
### Flutter Integration
- [x] Wire `MediaBloc` & `MediaRemoteDataSourceImpl` with `RefreshIndicator` & `AppShimmer` (`MediaPage`, `CreatePostBottomSheet`, `MediaCommentsBottomSheet`, `MediaProfilePage`)

---

## Phase 6 — Real-Time Messages & Offers (`message`)
### Backend (`src/modules/message/`)
- [x] `GET /messages/contacts`, `GET /messages/conversations`, `GET/POST .../messages`, `.../read` + Socket.IO `chat:send` / `chat:new_message` / `chat:delivered` / `chat:messages_read` / `chat:typing` / `user:presence_update`
- [x] `GET /offers`, `POST /offers/:id/read`, `POST /offers/read-all`, `POST /offers/:id/claim`
### Flutter Integration
- [x] Add `socket_io_client` to `App/pubspec.yaml`
- [x] Wire `MessagePage`, `ChatDetailPage`, `MessageOfferBanner`, `OfferListPage`, live unread badge, and `SocketService`

---

## Phase 7 — Live Streaming, PK, Multi-Guest & Agora Plug-in (`live`)
### Backend (`src/modules/live/`)
- [ ] Room lifecycle (`/live/rooms`, `join`, `leave`, `end`, `/token`) using `MockLiveTokenProvider` first
- [ ] Socket.IO live comments, floating hearts, live gift broadcast, viewer count, PK score & timer, Multi-guest seat requests
- [ ] 1-on-1 Paid Call start/tick/end billing (`coinsPerMinute`)
- [ ] **Agora Plug-in (when client provides `AGORA_APP_ID` & `AGORA_APP_CERTIFICATE`):** Install `agora-token`, enable `AgoraLiveTokenProvider`, set `LIVE_PROVIDER=agora`
### Flutter Integration
- [ ] Add `agora_rtc_engine` to `App/pubspec.yaml` (when keys arrive)
- [ ] Replace `LiveRoomController` mock timers/comments/coins with real Socket.IO + Agora RTC + REST calls

---

## Phase 8 — Production Hardening & Deployment
- [ ] Switch storage from `local` to S3 / Cloudflare R2 and OTP provider from `console` to real SMTP/SMS
- [ ] Add automated integration tests for Auth, Wallet/Gift `$transaction`, and Top-Up/Withdraw
- [ ] Configure Docker / PM2, HTTPS reverse proxy (Nginx/Cloudflare), and deploy to VPS/Cloud
- [ ] Point `ApiEndpoints.baseUrl` to production domain (`https://api.tuki.app/v1`)
