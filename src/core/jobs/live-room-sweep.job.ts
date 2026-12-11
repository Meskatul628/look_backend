import { logger } from '../logger/logger';

interface Sweeper {
  sweep(): Promise<{ ended: number }>;
}

/**
 * Every [intervalMs], ends lives whose host app has been disconnected for a
 * while (crash, force close, no network), so they leave Home.
 */
export function startLiveRoomSweepJob(sweeper: Sweeper, intervalMs = 15_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const res = await sweeper.sweep();
      if (res.ended) logger.info(res, 'Live sweep ended rooms or PK battles');
    } catch (err) {
      logger.error({ err }, 'Live room sweep failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  return {
    stop: () => clearInterval(timer),
    tick,
  };
}
