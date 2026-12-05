# Database Schema Blueprint (Prisma + MongoDB)

> **ORM:** Prisma (`provider = "mongodb"`)
> **Note:** Every model uses MongoDB ObjectId (`id String @id @default(auto()) @map("_id") @db.ObjectId`) and atomic wallet mutations require MongoDB Replica Set support for `prisma.$transaction`.

---

## Entity-Relationship Overview

```mermaid
erDiagram
    User ||--o| Wallet : owns
    User ||--o{ WalletTransaction : has
    User ||--o{ RefreshToken : has
    User ||--o{ UserFollow : follows
    User ||--o{ TopUpOrder : places
    User ||--o{ WithdrawRequest : requests
    User ||--o| ResellerApplication : submits
    User ||--o{ LiveRoom : hosts
    User ||--o{ MediaPost : creates
    LiveRoom ||--o{ GiftTransaction : receives
    LiveRoom ||--o{ PkBattle : participates
    Conversation ||--o{ ChatMessage : contains
    User ||--o{ UserOffer : receives
```

---

## Multi-File Prisma Schema Layout (`prisma/schema/`)

Schemas are split by feature inside `prisma/schema/` (configured via `"prisma": { "schema": "prisma/schema" }` in `package.json`):
- `base.prisma`, `auth_user.prisma`, `social.prisma`, `wallet_topup.prisma`, `withdraw_reseller.prisma`, `gift_level.prisma`, `live.prisma`, `media.prisma`, `message_offer.prisma`, `referral_support.prisma`.

### 1. Auth, Users, Social Graph, Moderation

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "mongodb"
  url      = env("DATABASE_URL")
}

enum Gender {
  Male
  Female
  Other
}

enum UserRole {
  USER
  HOST
  RESELLER
  ADMIN
}

enum OtpPurpose {
  SIGN_UP
  FORGOT_PASSWORD
}

model User {
  id                     String    @id @default(auto()) @map("_id") @db.ObjectId
  displayId              String    @unique // e.g. "100125" shown on Profile & Follow lists
  name                   String
  username               String    @unique // e.g. "@tuki_user"
  email                  String?   @unique
  phone                  String?   @unique
  passwordHash           String?
  googleId               String?   @unique
  isGuest                Boolean   @default(false)
  isVerified             Boolean   @default(false)
  role                   UserRole  @default(USER)

  avatarUrl              String?
  coverUrl               String?
  bio                    String    @default("")
  country                String    @default("Bangladesh")
  countryFlag            String    @default("🇧🇩")
  gender                 Gender?
  dateOfBirth            DateTime?

  // Level & VIP status (synced with MyLevel & ProfileHeaderCard)
  level                  Int       @default(0)
  isVip                  Boolean   @default(false)
  vipTier                String?   // e.g. "V Plus"
  historicalTopup        Int       @default(0)
  historicalConsumption  Int       @default(0)

  // Denormalized social counters for fast profile reads
  followersCount         Int       @default(0)
  followingCount         Int       @default(0)
  likesCount             Int       @default(0)

  // Referral (My Invitation)
  referralCode           String    @unique // e.g. "TUKI8849"
  referredByUserId       String?   @db.ObjectId

  // Host call rate (used in LiveRoomConnectModal)
  callCoinsPerMinute     Int       @default(60)
  isOnline               Boolean   @default(false)
  lastSeenAt             DateTime?

  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt

  wallet                 Wallet?
  refreshTokens          RefreshToken[]
  resellerApplication    ResellerApplication?

  @@index([country])
  @@index([level])
}

model RefreshToken {
  id         String   @id @default(auto()) @map("_id") @db.ObjectId
  userId     String   @db.ObjectId
  user       User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  tokenHash  String   @unique
  deviceInfo String?
  expiresAt  DateTime
  revokedAt  DateTime?
  createdAt  DateTime @default(now())

  @@index([userId])
}

model OtpCode {
  id          String     @id @default(auto()) @map("_id") @db.ObjectId
  target      String     // phone or email
  purpose     OtpPurpose
  codeHash    String
  attempts    Int        @default(0)
  expiresAt   DateTime
  consumedAt  DateTime?
  createdAt   DateTime   @default(now())

  @@index([target, purpose])
}

model UserFollow {
  id          String   @id @default(auto()) @map("_id") @db.ObjectId
  followerId  String   @db.ObjectId
  followingId String   @db.ObjectId
  createdAt   DateTime @default(now())

  @@unique([followerId, followingId])
  @@index([followerId])
  @@index([followingId])
}

model UserBlock {
  id            String   @id @default(auto()) @map("_id") @db.ObjectId
  blockerId     String   @db.ObjectId
  blockedUserId String   @db.ObjectId
  createdAt     DateTime @default(now())

  @@unique([blockerId, blockedUserId])
  @@index([blockerId])
}

model UserReport {
  id             String   @id @default(auto()) @map("_id") @db.ObjectId
  reporterId     String   @db.ObjectId
  reportedUserId String   @db.ObjectId
  reason         String   // Spam or Scam | Inappropriate Content | Harassment or Abuse | Fake Profile | Custom
  details        String?
  status         String   @default("OPEN") // OPEN | REVIEWED | DISMISSED
  createdAt      DateTime @default(now())

  @@index([reportedUserId])
}
```

### 2. Wallet, Top-Up, Withdraw, Gifts, Levels, Reseller

```prisma
enum WalletCurrency {
  DIAMONDS
  BEANS
}

enum WalletTxType {
  TOPUP_CREDIT
  GIFT_SENT
  GIFT_RECEIVED
  CALL_SPENT
  CALL_EARNED
  WITHDRAW_HOLD
  WITHDRAW_REFUND
  REFERRAL_BONUS
  OFFER_REWARD
}

enum TopUpCategory {
  Gold
  Silver
  Diamond
}

enum TopUpStatus {
  processing
  completed
  failed
}

enum PaymentMethod {
  bKash
  Nagad
}

enum WithdrawStatus {
  pending
  approved
  paid
  rejected
}

enum ResellerStatus {
  pending
  approved
  rejected
}

model Wallet {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  userId    String   @unique @db.ObjectId
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  diamonds  Int      @default(0) // Matches TopUp balance & My Diamonds
  beans     Int      @default(0) // Matches My Beans & WithdrawPage availableBeans
  updatedAt DateTime @updatedAt
}

model WalletTransaction {
  id           String         @id @default(auto()) @map("_id") @db.ObjectId
  userId       String         @db.ObjectId
  currency     WalletCurrency
  type         WalletTxType
  amount       Int            // Signed: +credit, -debit
  balanceAfter Int
  referenceId  String?        // TopUpOrder.id, GiftTransaction.id, WithdrawRequest.id, etc.
  note         String?
  createdAt    DateTime       @default(now())

  @@index([userId, createdAt])
}

model TopUpPackage {
  id             String        @id @default(auto()) @map("_id") @db.ObjectId
  category       TopUpCategory
  amount         Int
  originalAmount Int?
  priceBdt       Float
  clusterCount   Int           @default(1)
  isPopular      Boolean       @default(false)
  isActive       Boolean       @default(true)
  sortOrder      Int           @default(0)

  @@index([category, isActive])
}

model TopUpOrder {
  id             String        @id @default(auto()) @map("_id") @db.ObjectId
  orderCode      String        @unique // e.g. "TK-20261125-04"
  userId         String        @db.ObjectId
  packageId      String        @db.ObjectId
  categoryName   TopUpCategory
  amount         Int
  priceBdt       Float
  method         PaymentMethod
  accountNumber  String        // Stored masked or full encrypted + masked display
  gatewayTxnId   String?       // Optional bKash/Nagad Txn ID when submitted
  status         TopUpStatus   @default(processing)
  currentStep    Int           @default(2) // 1: Submitted, 2: Verifying, 3: Credited
  statusMessage  String
  createdAt      DateTime      @default(now())
  completedAt    DateTime?

  @@index([userId, createdAt])
  @@index([status])
}

model WithdrawRequest {
  id            String         @id @default(auto()) @map("_id") @db.ObjectId
  userId        String         @db.ObjectId
  beansAmount   Int            // Minimum 100
  bdtAmount     Float          // Rate: 100 Beans = 10 BDT
  method        PaymentMethod
  accountNumber String
  status        WithdrawStatus @default(pending)
  adminNote     String?
  createdAt     DateTime       @default(now())
  processedAt   DateTime?

  @@index([userId, createdAt])
  @@index([status])
}

model GiftCatalogItem {
  id          String  @id @default(auto()) @map("_id") @db.ObjectId
  tab         String  // Hot | Lucky | Luxury | Privilege
  name        String
  icon        String  // Emoji or Lottie/CDN asset URL
  price       Int     // Diamond cost per unit
  levelBadge  String? // e.g. "Lv9", "Lv10", "Lv20", "Lv30"
  minLevel    Int     @default(0)
  isActive    Boolean @default(true)
  sortOrder   Int     @default(0)

  @@index([tab, isActive])
}

model GiftTransaction {
  id          String   @id @default(auto()) @map("_id") @db.ObjectId
  senderId    String   @db.ObjectId
  recipientId String   @db.ObjectId
  giftId      String   @db.ObjectId
  giftName    String
  giftIcon    String
  quantity    Int      // e.g. 1, 17, 37, 77
  unitPrice   Int
  totalCoins  Int
  beansEarned Int
  contextType String   // LIVE_ROOM | MEDIA_POST | CHAT
  contextId   String?  // LiveRoom.id, MediaPost.id, or Conversation.id
  createdAt   DateTime @default(now())

  @@index([senderId, createdAt])
  @@index([recipientId, createdAt])
  @@index([createdAt])
}

model LevelRule {
  id              String @id @default(auto()) @map("_id") @db.ObjectId
  level           Int    @unique // 0..10, 20
  label           String // "Lv0" .. "Lv10", "Lv20"
  requiredPoints  Int    // 0, 10000, 30000, ..., 300000000, 1000000000
}

model ResellerApplication {
  id           String         @id @default(auto()) @map("_id") @db.ObjectId
  userId       String         @unique @db.ObjectId
  user         User           @relation(fields: [userId], references: [id], onDelete: Cascade)
  fullName     String
  phone        String
  gender       Gender
  dateOfBirth  DateTime
  selfieUrl    String
  nidFrontUrl  String
  nidBackUrl   String
  status       ResellerStatus @default(pending)
  adminNote    String?
  createdAt    DateTime       @default(now())
  updatedAt    DateTime       @updatedAt
}
```

### 3. Live Streaming (Agora), PK, Multi-Guest, Media, Chat, Offers, Support

```prisma
enum LiveMode {
  live
  party
}

enum LiveRoomStatus {
  PREVIEW
  LIVE
  ENDED
}

model LiveRoom {
  id             String         @id @default(auto()) @map("_id") @db.ObjectId
  hostId         String         @db.ObjectId
  channelName    String         @unique // Agora channel name
  title          String?
  mode           LiveMode       @default(live)
  status         LiveRoomStatus @default(LIVE)
  countryFlag    String         @default("🇧🇩")
  coinsPerMinute Int            @default(60)
  viewerCount    Int            @default(0)
  heartCount     Int            @default(0)
  isPkActive     Boolean        @default(false)
  activePkId     String?        @db.ObjectId
  startedAt      DateTime       @default(now())
  endedAt        DateTime?

  @@index([status, mode])
  @@index([hostId])
}

model PkBattle {
  id             String   @id @default(auto()) @map("_id") @db.ObjectId
  roomId         String   @db.ObjectId
  hostAId        String   @db.ObjectId
  hostBId        String   @db.ObjectId
  hostAPoints    Int      @default(0)
  hostBPoints    Int      @default(0)
  status         String   @default("ACTIVE") // ACTIVE | FINISHED
  startedAt      DateTime @default(now())
  endsAt         DateTime
}

model MultiGuestRequest {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  roomId    String   @db.ObjectId
  userId    String   @db.ObjectId
  status    String   @default("PENDING") // PENDING | ACCEPTED | REJECTED | LEFT
  seatIndex Int?
  createdAt DateTime @default(now())

  @@unique([roomId, userId])
}

model MediaPost {
  id            String   @id @default(auto()) @map("_id") @db.ObjectId
  authorId      String   @db.ObjectId
  content       String
  mediaItems    Json     // Array<{ url: string, isVideo: boolean, thumbnail?: string }>
  likesCount    Int      @default(0)
  commentsCount Int      @default(0)
  createdAt     DateTime @default(now())

  @@index([authorId, createdAt])
  @@index([createdAt])
}

model MediaPostLike {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  postId    String   @db.ObjectId
  userId    String   @db.ObjectId
  createdAt DateTime @default(now())

  @@unique([postId, userId])
}

model MediaComment {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  postId    String   @db.ObjectId
  authorId  String   @db.ObjectId
  content   String
  createdAt DateTime @default(now())

  @@index([postId, createdAt])
}

model Conversation {
  id             String    @id @default(auto()) @map("_id") @db.ObjectId
  participantIds String[]  @db.ObjectId
  lastMessage    String    @default("")
  lastMessageAt  DateTime  @default(now())
  createdAt      DateTime  @default(now())

  @@index([participantIds])
}

model ChatMessage {
  id             String   @id @default(auto()) @map("_id") @db.ObjectId
  conversationId String   @db.ObjectId
  senderId       String   @db.ObjectId
  type           String   @default("TEXT") // TEXT | GIFT
  text           String
  giftPayload    Json?
  isRead         Boolean  @default(false)
  createdAt      DateTime @default(now())

  @@index([conversationId, createdAt])
}

model Offer {
  id          String   @id @default(auto()) @map("_id") @db.ObjectId
  title       String
  description String
  tag         String   // Top-Up Bonus | VIP Deal | Live Event | Referral
  rewardText  String
  validUntil  String
  accentColor String   @default("#FF1F6D")
  isActive    Boolean  @default(true)
  createdAt   DateTime @default(now())
}

model UserOffer {
  id        String    @id @default(auto()) @map("_id") @db.ObjectId
  userId    String    @db.ObjectId
  offerId   String    @db.ObjectId
  isNew     Boolean   @default(true)
  isClaimed Boolean   @default(false)
  claimedAt DateTime?

  @@unique([userId, offerId])
  @@index([userId, isNew])
}

model ReferralLog {
  id             String   @id @default(auto()) @map("_id") @db.ObjectId
  referrerId     String   @db.ObjectId
  referredUserId String   @unique @db.ObjectId
  bonusDiamonds  Int      @default(500)
  createdAt      DateTime @default(now())

  @@index([referrerId])
}

model SupportTicket {
  id        String   @id @default(auto()) @map("_id") @db.ObjectId
  userId    String   @db.ObjectId
  email     String
  subject   String
  message   String
  status    String   @default("OPEN")
  createdAt DateTime @default(now())

  @@index([userId])
}
```
