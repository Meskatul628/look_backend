import { env } from '../config/env';

const idParam = (name: string, description: string) => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
});

const paginationParams = [
  { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
  {
    name: 'limit',
    in: 'query',
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  },
];

const jsonRef = (schemaName: string) => ({
  'application/json': { schema: { $ref: `#/components/schemas/${schemaName}` } },
});

const bearerSecurity = [{ bearerAuth: [] }];

export const openApiSpec: Record<string, unknown> = {
  openapi: '3.0.3',
  info: {
    title: 'Tuki Backend API',
    version: '1.0.0',
    description:
      'Production Clean Architecture REST + Socket.IO API for the Tuki (Look) Flutter application.',
  },
  servers: [{ url: env.PUBLIC_BASE_URL, description: `Current (${env.NODE_ENV})` }],
  tags: [
    { name: 'System', description: 'Health, readiness & service info' },
    { name: 'Auth', description: 'Registration, OTP, Login, Refresh & Password Reset' },
    { name: 'Messages', description: 'Conversations, real-time messages & offers' },
    { name: 'Media', description: 'Social posts, likes & comments' },
    { name: 'User', description: 'Profiles, follow graph, blocks & reports' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string' },
              details: { nullable: true },
            },
          },
          requestId: { type: 'string', nullable: true },
        },
      },
      RegisterRequest: {
        type: 'object',
        required: ['name', 'email', 'phone', 'password', 'gender', 'dateOfBirth'],
        properties: {
          name: { type: 'string', example: 'Ayaan Rahman' },
          email: { type: 'string', format: 'email' },
          phone: { type: 'string', example: '+8801712345678' },
          password: { type: 'string', minLength: 8 },
          gender: { type: 'string', enum: ['Male', 'Female', 'Other'] },
          dateOfBirth: { type: 'string', example: '15 / 05 / 2000' },
          referralCode: { type: 'string' },
        },
      },
      LoginRequest: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string' },
        },
      },
      SendMessageRequest: {
        type: 'object',
        required: ['text'],
        properties: {
          text: { type: 'string', maxLength: 4000 },
          type: { type: 'string', enum: ['TEXT', 'GIFT', 'IMAGE'], default: 'TEXT' },
          clientMessageId: { type: 'string' },
          replyToMessageId: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
        },
      },
      CreateCommentRequest: {
        type: 'object',
        required: ['content'],
        properties: {
          content: { type: 'string', minLength: 1, maxLength: 500 },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['System'],
        summary: 'Liveness probe',
        responses: { '200': { description: 'Service is up' } },
      },
    },
    '/ready': {
      get: {
        tags: ['System'],
        summary: 'Readiness probe (Database ping)',
        responses: {
          '200': { description: 'Database connected and ready' },
          '503': { description: 'Database unavailable' },
        },
      },
    },
    [`${env.API_PREFIX}/auth/register`]: {
      post: {
        tags: ['Auth'],
        summary: 'Register user and dispatch sign-up OTP',
        requestBody: { required: true, content: jsonRef('RegisterRequest') },
        responses: {
          '201': { description: 'Registration pending OTP verification' },
          '409': { description: 'Email or phone already exists' },
        },
      },
    },
    [`${env.API_PREFIX}/auth/login`]: {
      post: {
        tags: ['Auth'],
        summary: 'Sign in with email & password',
        requestBody: { required: true, content: jsonRef('LoginRequest') },
        responses: {
          '200': { description: 'Authenticated session returned' },
          '401': { description: 'Invalid credentials' },
          '403': { description: 'Account unverified, suspended, or banned' },
          '429': { description: 'Too many failed login attempts' },
        },
      },
    },
    [`${env.API_PREFIX}/messages/conversations`]: {
      get: {
        tags: ['Messages'],
        summary: 'List authenticated user conversations',
        security: bearerSecurity,
        responses: { '200': { description: 'Conversation summaries' } },
      },
    },
    [`${env.API_PREFIX}/messages/conversations/{peerId}/messages`]: {
      get: {
        tags: ['Messages'],
        summary: 'Fetch paginated chat messages with peer',
        security: bearerSecurity,
        parameters: [idParam('peerId', 'Peer User ObjectId'), ...paginationParams],
        responses: {
          '200': { description: 'Messages list' },
          '400': { description: 'Invalid ObjectId or query params' },
        },
      },
      post: {
        tags: ['Messages'],
        summary: 'Send chat message to peer',
        security: bearerSecurity,
        parameters: [idParam('peerId', 'Peer User ObjectId')],
        requestBody: { required: true, content: jsonRef('SendMessageRequest') },
        responses: {
          '201': { description: 'Created message' },
          '400': { description: 'Validation error' },
        },
      },
    },
    [`${env.API_PREFIX}/media/posts`]: {
      get: {
        tags: ['Media'],
        summary: 'List feed or author posts',
        security: bearerSecurity,
        parameters: [
          { name: 'authorId', in: 'query', schema: { type: 'string' } },
          ...paginationParams,
        ],
        responses: { '200': { description: 'Paginated media posts' } },
      },
    },
    [`${env.API_PREFIX}/media/posts/{postId}`]: {
      delete: {
        tags: ['Media'],
        summary: 'Delete post and clean up stored media files',
        security: bearerSecurity,
        parameters: [idParam('postId', 'Post ObjectId')],
        responses: {
          '200': { description: 'Post deleted' },
          '403': { description: 'Not post owner' },
          '404': { description: 'Post not found' },
        },
      },
    },
    [`${env.API_PREFIX}/media/posts/{postId}/comments`]: {
      post: {
        tags: ['Media'],
        summary: 'Add comment to a post',
        security: bearerSecurity,
        parameters: [idParam('postId', 'Post ObjectId')],
        requestBody: { required: true, content: jsonRef('CreateCommentRequest') },
        responses: { '201': { description: 'Comment added' } },
      },
    },
    [`${env.API_PREFIX}/users/{userId}/profile`]: {
      get: {
        tags: ['User'],
        summary: 'Fetch public profile or "me"',
        security: bearerSecurity,
        parameters: [
          {
            name: 'userId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: { '200': { description: 'Public user profile' } },
      },
    },
  },
};
