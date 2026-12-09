export interface LegalConfigEntity {
  termsContent: string;
  privacyContent: string;
  updatedAt: string;
}

export interface UpdateLegalConfigInput {
  termsContent: string;
  privacyContent: string;
}

export const DEFAULT_TERMS_CONTENT = [
  '1. Acceptance of Terms',
  'By creating an account or using Look, you agree to comply with these Terms & Conditions and all applicable laws.',
  '',
  '2. Eligibility & Account Security',
  'You must be at least 18 years old to use Look. You are responsible for keeping your password and account credentials confidential.',
  '',
  '3. Community & Live Guidelines',
  'Harassment, hate speech, nudity, scams, or illegal content in live streams, chats, or profiles are strictly prohibited and may result in permanent suspension.',
  '',
  '4. Virtual Items & Top-Ups',
  'Diamonds, Beans, and gifts purchased via Top-Up are virtual items with no cash value outside Look and are non-refundable once delivered.',
  '',
  '5. Moderation & Enforcement',
  'We reserve the right to suspend or permanently ban accounts that violate community rules or receive verified abuse reports.',
].join('\n');

export const DEFAULT_PRIVACY_CONTENT = [
  '1. Information We Collect',
  'We collect account details you provide (such as name, username, email, profile photo, and country) along with basic usage and safety logs.',
  '',
  '2. How We Use Your Data',
  'Your information is used to operate live streams, process diamond top-ups and withdrawals, personalize your experience, and keep the community safe.',
  '',
  '3. Safety, Reporting & Blocking',
  'When you report or block a user, we record the report details so our moderation team can review abuse and protect users.',
  '',
  '4. Data Protection & Sharing',
  'We do not sell your personal information. Data is only shared when required to deliver core services or comply with legal obligations.',
  '',
  '5. Contact & Data Requests',
  'For privacy questions or account data requests, contact our support team at Lookstreamlive@gmail.com.',
].join('\n');
