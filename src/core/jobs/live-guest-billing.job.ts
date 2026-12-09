import { logger } from '../logger/logger';

interface Biller {
  billDueGuests(now?: Date): Promise<{ charged: number; removed: number }>;
}

/**
 * Charges Live Now guests every minute (checked every [intervalMs]) and takes
 * guests who run out of diamonds off their seat.
 */
export function startLiveGuestBillingJob(biller: Biller, intervalMs = 10_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const res = await biller.billDueGuests();
      if (res.charged || res.removed) {
        logger.debug(res, 'Live guest billing tick');
      }
    } catch (err) {
      logger.error({ err }, 'Live guest billing tick failed');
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
