import { Router } from 'express';
import { AppContainer } from '@core/di/container';
import { createAdminRoutes } from './admin/presentation/routes/admin.routes';
import { createAuthRoutes } from './auth/presentation/routes/auth.routes';
import { createDiscoverRoutes } from './discover/presentation/routes/discover.routes';
import { createInvitationRoutes } from './invitation/presentation/routes/invitation.routes';
import { createLiveRoutes } from './live/presentation/routes/live.routes';
import { createMediaRoutes } from './media/presentation/routes/media.routes';
import { createMessageRoutes } from './message/presentation/routes/message.routes';
import { createRankingRoutes } from './ranking/presentation/routes/ranking.routes';
import { createResellerRoutes } from './reseller/presentation/routes/reseller.routes';
import { createSupportRoutes } from './support/presentation/routes/support.routes';
import { createUserRoutes } from './user/presentation/routes/user.routes';
import { createWalletRoutes } from './wallet/presentation/routes/wallet.routes';

export function registerModuleRoutes(apiRouter: Router, container: AppContainer): void {
  apiRouter.use(
    '/admin',
    createAdminRoutes(container.controllers.admin, container.loadAccountStatus),
  );
  apiRouter.use('/auth', createAuthRoutes(container.controllers.auth));
  apiRouter.use('/hosts', createDiscoverRoutes(container.controllers.discover));
  apiRouter.use(
    '/live',
    createLiveRoutes(container.controllers.live, container.controllers.livePk),
  );
  apiRouter.use('/media', createMediaRoutes(container.controllers.media));
  apiRouter.use('/ranking', createRankingRoutes(container.controllers.ranking));
  apiRouter.use('/invitation', createInvitationRoutes(container.controllers.invitation));
  apiRouter.use('/reseller', createResellerRoutes(container.controllers.reseller));
  apiRouter.use('/support', createSupportRoutes(container.controllers.support));

  // Multi-prefix modules (/user & /users, /wallet & /topup & /gifts & /withdraw & /levels, /messages & /offers)
  apiRouter.use(createUserRoutes(container.controllers.user));
  apiRouter.use(createWalletRoutes(container.controllers.wallet));
  apiRouter.use(createMessageRoutes(container.controllers.message));
}
