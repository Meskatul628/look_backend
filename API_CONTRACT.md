# API & Socket.IO Contract

> **Base URL:** `/api/v1` (aligned with `App/lib/core/constants/api_endpoints.dart`)
> **Auth Header:** `Authorization: Bearer <accessToken>` on all protected routes.
> **Standard Response Envelope:** `{ "success": true, "message": "...", "data": ..., "meta": ... }`

---

## 1. Auth (`sign_in`, `sign_up`, `otp_sign_up`, `forgot_password`, `otp_forgot_password`, `set_password_forgot_password`)

| Method | Path | Auth | Request Body / Params | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `POST` | `/auth/register` | No | `{ name, email, password, phone, country, countryFlag?, gender, dateOfBirth, referralCode? }` | `{ userId, phone, otpExpiresIn: 300 }` | `SignUpPage` |
| `POST` | `/auth/otp/verify` | No | `{ phone, otp }` (4-digit OTP) | `{ accessToken, refreshToken, user }` | `OtpSignUpPage` |
| `POST` | `/auth/otp/resend` | No | `{ phone }` | `{ sent: true, retryAfter: 30 }` | `OtpSignUpPage` |
| `POST` | `/auth/login` | No | `{ email, password }` | `{ accessToken, refreshToken, user }` | `SignInPage` |
| `POST` | `/auth/google` | No | `{ idToken }` | `{ accessToken, refreshToken, user }` | `SignInSocialSection` |
| `POST` | `/auth/guest-login` | No | `{ deviceId? }` | `{ accessToken, refreshToken, user }` | `ApiEndpoints.guestLogin` |
| `POST` | `/auth/refresh-token` | No | `{ refreshToken }` | `{ accessToken, refreshToken }` | `AuthInterceptor` |
| `POST` | `/auth/logout` | Yes | `{ refreshToken }` | `{ loggedOut: true }` | `SettingPage` logout |
| `POST` | `/auth/forgot-password` | No | `{ email }` | `{ isSent: true, email }` | `ForgotPasswordPage` |
| `POST` | `/auth/forgot-password/verify-otp` | No | `{ email, otp }` (4-digit OTP) | `{ isValid: true, resetToken, email }` | `OtpForgotPasswordPage` |
| `POST` | `/auth/forgot-password/resend-otp` | No | `{ email }` | `{ sent: true, retryAfter: 30 }` | `OtpForgotPasswordPage` |
| `POST` | `/auth/forgot-password/reset` | No | `{ email, resetToken, newPassword }` | `{ isSuccess: true, message }` | `SetPasswordForgotPasswordPage` |

---

## 2. User, Profile, Follow, Block & Report (`profile`, `edit_profile`, `setting`)

| Method | Path | Auth | Request Body / Query | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/user/profile` | Yes | — | `{ id, displayId, name, username, avatarUrl, coverUrl, bio, phone, gender, dateOfBirth, country, countryFlag, level, isVip, vipTier, followersCount, followingCount, likesCount, referralCode, diamonds, beans }` | `ProfilePage`, `MediaProfilePage('me')` |
| `PUT` | `/user/profile/update` | Yes | `multipart/form-data` or JSON: `{ name?, bio?, phone?, dateOfBirth?, country?, avatar?, cover? }` | Updated user profile object | `EditProfilePage`, `MediaProfilePage` |
| `GET` | `/users/:userId/profile` | Yes | — | Public profile + `isFollowing`, `postsCount` | `MediaProfilePage` |
| `POST` | `/users/:userId/follow` | Yes | — | `{ isFollowing: true/false, followersCount, followingCount }` | `FollowListPage`, `MediaFeedCard`, `LiveRoomTopBar` |
| `GET` | `/users/:userId/following` | Yes | `?search=&page=1&limit=20` | `List<{ id, displayId, name, avatarUrl, countryFlag, level, isVip, isFollowing }>` | `FollowListPage` (Following tab) |
| `GET` | `/users/:userId/followers` | Yes | `?search=&page=1&limit=20` | `List<{ id, displayId, name, avatarUrl, countryFlag, level, isVip, isFollowing }>` | `FollowListPage` (Followers tab) |
| `PUT` | `/user/change-password` | Yes | `{ currentPassword, newPassword (6–128 chars, must differ from current) }` | `{ updated: true, accessToken, refreshToken }` — all existing sessions are revoked; the returned pair is the new session for this device and must replace the stored tokens. Errors are `400` (wrong current password, same password, no password on account), rate-limited like `/auth/*` | `ChangePasswordPage` |
| `GET` | `/user/blocks` | Yes | — | `List<{ id, displayId, name, username, avatarUrl }>` | `BlockListPage` |
| `POST` | `/users/:userId/block` | Yes | — | `{ blocked: true }` | `UserReportBlockSheet` |
| `DELETE` | `/users/:userId/block` | Yes | — | `{ unblocked: true }` | `BlockListPage` |
| `POST` | `/users/:userId/report` | Yes | `{ reason, details? }` | `{ reportId, status: "OPEN" }` | `UserReportReasonSheet` |

---

## 3. Discover, Level, Ranking, Invitation & Support (`home_discover`, `my_level`, `ranking`, `my_invaitation`, `setting`)

| Method | Path | Auth | Request Body / Query | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/hosts/discover` | Yes | `?tab=all\|party\|pk\|following&region=&search=&page=1&limit=20` | `List<{ roomId, hostId, displayId, name, flag, coinsPerMinute, level, live, mode, isPkActive, viewerCount, image }>` | `HomePage`, `HostGridSection`, `LiveStreamGrid` |
| `GET` | `/hosts/details/:hostId` | Yes | — | Host detail + active room info | `ApiEndpoints.hostDetails` |
| `GET` | `/levels/me` | Yes | — | `{ level, label, points, historicalTopup, historicalConsumption, nextLevel, nextLabel, nextRequiredPoints, remainingPoints, isMax, progress (0..1), rules: [{ level, label, requiredPoints }] }` — `points = max(historicalTopup, historicalConsumption)`; consumption = gift sending + private video call spending | `MyLevelPage`, `LevelProgressCard`, `LevelRuleTable` |
| `GET` | `/ranking` | Yes | `?period=weekly\|monthly` | `List<{ rank, userId, name, level, score, avatarUrl }>` (Top 15) — gift receivers ranked by beans earned from gifts in the last 7 (`weekly`) or 30 (`monthly`) days; `score` is a formatted string; banned users are excluded; `[]` when nobody received gifts in the period | `RankingPage` |
| `GET` | `/invitation/me` | Yes | — | `{ referralCode, bonusDiamonds: 500, invitedCount, totalEarnedDiamonds }` | `MyInvaitationPage` |
| `POST` | `/support/tickets` | Yes | `{ email, subject, message }` | `{ ticketId, status: "OPEN" }` | `CustomerServicePage` |

---

## 4. Wallet, Top-Up, Withdraw, Gifts & Reseller (`top_up`, `withdraw`, `gift`, `resaller`)

| Method | Path | Auth | Request Body / Query | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/wallet/balance` | Yes | — | `{ diamonds, beans, level, vipTier }` | `ProfileWalletCard`, `TopUpPage`, `WithdrawPage` |
| `GET` | `/wallet/packages` | Yes | `?category=Gold\|Silver\|Diamond` | `List<{ id, category, amount, originalAmount, priceBdt, clusterCount, isPopular }>` | `TopUpCatalog`, `TopUpPage` |
| `POST` | `/topup/orders` | Yes | `{ packageId, method: "bKash"\|"Nagad", accountNumber, gatewayTxnId? }` | `{ order }` (`status: "processing"`, `currentStep: 2`, `orderCode`) | `TopUpPaymentSheet` |
| `GET` | `/topup/orders` | Yes | `?status=processing\|completed\|failed&page=1` | `{ currentProcesses: [...], previousPurchases: [...] }` | `TopUpHistoryPage` |
| `GET` | `/topup/orders/:orderId` | Yes | — | Single `TopUpHistoryItem` detail | `TopUpHistoryPage` detail modal |
| `POST` | `/wallet/verify-purchase` | Yes | `{ orderId, gatewayTxnId? }` | `{ verified, order, newBalance }` | `ApiEndpoints.verifyPurchase` / Admin webhook |
| `GET` | `/gifts/catalog` | Yes | `?tab=Hot\|Lucky\|Luxury\|Privilege` | `List<{ id, tab, name, icon, price, levelBadge, minLevel }>` | `AppGiftCatalog`, `AppGiftModal` |
| `POST` | `/gifts/send` | Yes | `{ giftId, quantity, recipientId, contextType: "LIVE_ROOM"\|"MEDIA_POST"\|"CHAT", contextId? }` | `{ transaction, newDiamondsBalance, hostPoints? }` | `AppGiftModal` -> Live/Media/Chat |
| `POST` | `/withdraw/requests` | Yes | `{ beansAmount, method: "bKash"\|"Nagad", accountNumber }` (min 100 beans; `bdtAmount = beansAmount / 10`) | `{ withdrawRequest, remainingBeans }` | `WithdrawPage` |
| `GET` | `/withdraw/requests` | Yes | `?page=1&limit=20` | List of user's withdraw requests | Withdraw tracking |
| `POST` | `/reseller/apply` | Yes | `multipart/form-data`: `fullName, phone, gender, dateOfBirth, selfie, nidFront, nidBack` | `{ applicationId, status: "pending" }` | `ResallerPage` |
| `GET` | `/reseller/application/me` | Yes | — | Current reseller application status or `null` | `ResallerPage` |

---

## 5. Media Feed (`media`)

| Method | Path | Auth | Request Body / Query | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/media/posts` | Yes | `?authorId=&page=1&limit=20` | `List<MediaPost>` with `isLiked`, `isFollowing`, `commentsCount` | `MediaFeedListView`, `MediaProfilePage` |
| `POST` | `/media/posts` | Yes | `multipart/form-data`: `content`, `files[]` (images/videos) | Created `MediaPost` | `CreatePostBottomSheet` |
| `POST` | `/media/posts/:postId/like` | Yes | — | `{ isLiked, likesCount }` | `MediaPostActions` |
| `GET` | `/media/posts/:postId/comments` | Yes | `?page=1&limit=30` | `List<MediaComment>` | `MediaCommentsBottomSheet` |
| `POST` | `/media/posts/:postId/comments` | Yes | `{ content }` | Created `MediaComment` | `MediaCommentsBottomSheet` |

---

## 6. Messages & Offers (`message`)

| Method | Path | Auth | Request Body / Query | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `GET` | `/messages/conversations` | Yes | — | `List<{ conversationId, peer: { id, name, avatarUrl, isOnline }, lastMessage, lastMessageAt, unreadCount }>` | `MessagePage` |
| `GET` | `/messages/conversations/:peerId/messages` | Yes | `?page=1&limit=30` | `{ conversationId, messages: List<{ id, senderId, type, text, giftPayload, createdAt }> }` | `ChatDetailPage` |
| `POST` | `/messages/conversations/:peerId/messages` | Yes | `{ text }` | Created `ChatMessage` (also emitted via Socket.IO) | `ChatDetailPage` |
| `POST` | `/messages/conversations/:conversationId/read` | Yes | — | `{ markedRead: true }` | `ChatDetailPage` |
| `GET` | `/offers` | Yes | `?filter=all\|new` | `{ totalCount, newOfferCount, offers: List<OfferItem> }` | `MessageOfferBanner`, `OfferListPage` |
| `POST` | `/offers/:offerId/read` | Yes | — | `{ newOfferCount }` | `OfferListPage` |
| `POST` | `/offers/read-all` | Yes | — | `{ newOfferCount: 0 }` | `OfferListPage` |
| `POST` | `/offers/:offerId/claim` | Yes | — | `{ offer, newOfferCount }` | `OfferListPage` |

---

## 7. Live Streaming, Agora Token, PK & Multi-Guest (`live`)

| Method | Path | Auth | Request Body / Query | Response `data` | Flutter Mapping |
| :--- | :--- | :---: | :--- | :--- | :--- |
| `POST` | `/live/rooms` | Yes | `{ mode: "live"\|"party", title? }` | `{ room, channelName, provider: "mock"\|"agora", rtcToken, uid }` | `LiveBroadcastPage` (`Go Live Now` / `Start Party Room`) |
| `POST` | `/live/rooms/:roomId/join` | Yes | — | `{ room, channelName, provider, rtcToken, uid, recentComments, activePk }` | `LiveRoomViewerPage` |
| `POST` | `/live/rooms/:roomId/leave` | Yes | — | `{ left: true }` | `LiveRoomViewerPage` close |
| `POST` | `/live/rooms/:roomId/end` | Yes | — | `{ ended: true, summary }` | Host ends live |
| `GET` | `/live/rooms/:roomId/token` | Yes | `?role=publisher\|subscriber` | `{ provider, channelName, rtcToken, uid, expiresAt }` | Agora token refresh (deferred until client keys arrive) |
| `POST` | `/live/rooms/:roomId/pk/toggle` | Yes | `{ opponentHostId? }` | `{ isPkActive, pkBattle }` | `LiveRoomBottomBar` PK toggle |
| `POST` | `/live/rooms/:roomId/multi-guest/request` | Yes | — | `{ requestId, status: "PENDING" }` | `LiveMultiGuestModal` |
| `DELETE` | `/live/rooms/:roomId/multi-guest/request` | Yes | — | `{ cancelled: true }` | `LiveMultiGuestModal` |
| `POST` | `/live/rooms/:roomId/call/start` | Yes | — | `{ room, callId, coinsPerMinute, remainingDiamonds, level, levelUp, token, role }` — the call fee is added to the caller's `historicalConsumption` and the level is recalculated | `LiveRoomConnectModal` |

---

## 8. Real-Time Socket.IO Events (`/socket.io` with `auth: { token }`)

### Chat Events
- **Client -> Server:** `chat:send` `{ peerId, text }`
- **Server -> Client:** `chat:new_message` `{ conversationId, message }`
- **Server -> Client:** `offer:new` `{ offer, newOfferCount }`

### Live Room Events
- **Client -> Server:** `live:join` `{ roomId }` | `live:leave` `{ roomId }`
- **Client -> Server:** `live:comment` `{ roomId, message }`
- **Server -> Room:** `live:comment_broadcast` `{ userName, message, userLevel, isVip, isGift, giftName, giftIcon }`
- **Client -> Server:** `live:heart` `{ roomId, count }`
- **Server -> Room:** `live:heart_broadcast` `{ heartCount }`
- **Server -> Room:** `live:gift_broadcast` `{ senderName, giftName, giftIcon, quantity, totalCoins, hostPoints, opponentPoints? }`
- **Server -> Room:** `live:viewer_count` `{ viewerCount }`
- **Server -> Room:** `live:pk_update` `{ isPkActive, hostPoints, opponentPoints, endsAt }`
- **Server -> Room/User:** `live:multi_guest_update` `{ userId, status, seatIndex? }`
