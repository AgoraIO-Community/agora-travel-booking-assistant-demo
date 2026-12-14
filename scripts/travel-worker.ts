import { travelStore, redisConnection } from '../lib/travel/store';
import { DuffelProvider, assertTestToken } from '../lib/travel/provider';
import { dispatchSession } from '../lib/travel/worker';

let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });
async function main() {
  assertTestToken();
  const redis = redisConnection();
  await redis.ping();
  const provider = new DuffelProvider();
  console.log('Travel sandbox worker ready. Redis supplies durable dispatch records.');
  while (!stopping) {
    try {
      for (const id of await travelStore.active()) {
        if (stopping) break;
        try { await dispatchSession(id, provider); }
        catch { console.error('A travel operation could not be checked; retained for recovery.'); }
      }
    } catch { console.error('Redis unavailable; no new provider mutations will be dispatched.'); }
    if (!stopping) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  await redis.quit();
}
main().catch(() => { console.error('Worker startup failed. Check Redis and Duffel test configuration.'); process.exitCode = 1; });
