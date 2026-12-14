import { randomInt } from 'node:crypto';
import Redis from 'ioredis';
import { TOKEN_LIFETIME_SECONDS } from '../agora';
import { pending, type TravelState, TravelError } from './state';

export interface StateStore {
  create(state: TravelState): Promise<void>;
  read(id: string): Promise<TravelState>;
  update<T>(id: string, change: (state: TravelState) => T): Promise<T>;
  active(limit?: number): Promise<string[]>;
}
const namespace = '{travel-sandbox}';
const activeKey = namespace + ':pending';
const key = (id: string) => namespace + ':session:' + id;
const commit = `
if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
if ARGV[3] == '1' then redis.call('SADD', KEYS[2], ARGV[4])
else redis.call('SREM', KEYS[2], ARGV[4]); redis.call('EXPIRE', KEYS[1], 86400) end
return 1`;
const runtime = globalThis as typeof globalThis & { travelRedis?: Redis };
export function redisConnection() {
  if (!process.env.REDIS_URL) throw new TravelError('configuration', 'REDIS_URL is required for travel bookings.', 503);
  return runtime.travelRedis ??= new Redis(process.env.REDIS_URL, { connectTimeout: 4000, maxRetriesPerRequest: 1, lazyConnect: true });
}
// RTM identities are shared across all channels in an Agora project.
const localAgentUids = new Set<string>();
export async function reserveAgentUid(appId: string, requesterId: string) {
  const redis = process.env.REDIS_URL ? redisConnection() : undefined;
  const ttl = TOKEN_LIFETIME_SECONDS + 120;
  for (let attempt = 0; attempt < 8; attempt++) {
    // Browser UIDs are below 10,000,000.
    const uid = randomInt(10_000_000, 2_147_483_648);
    if (uid === Number(requesterId)) continue;
    const reservation = namespace + ':agent-uid:' + appId + ':' + uid;
    if (redis) {
      if (await redis.set(reservation, '1', 'EX', ttl, 'NX')) return String(uid);
    } else if (!localAgentUids.has(reservation)) {
      // General voice sessions also work without a booking store.
      localAgentUids.add(reservation);
      setTimeout(() => localAgentUids.delete(reservation), ttl * 1000).unref();
      return String(uid);
    }
  }
  throw new TravelError('agent_uid_unavailable', 'Unable to reserve an agent UID.', 503);
}

export class RedisStateStore implements StateStore {
  async create(state: TravelState) {
    const result = await redisConnection().set(key(state.id), JSON.stringify(state), 'EX', 86400, 'NX');
    if (!result) throw new TravelError('session_conflict', 'Please start again.', 409);
  }
  async read(id: string) {
    const value = await redisConnection().get(key(id));
    if (!value) throw new TravelError('session_expired', 'This test session has expired. Start again.', 401);
    return JSON.parse(value) as TravelState;
  }
  async update<T>(id: string, change: (state: TravelState) => T): Promise<T> {
    const redis = redisConnection();
    for (let attempt = 0; attempt < 12; attempt++) {
      const raw = await redis.get(key(id));
      if (!raw) throw new TravelError('session_expired', 'This test session has expired.', 401);
      const state = JSON.parse(raw) as TravelState;
      const result = change(state); // Pure callback: retries must not perform external effects.
      state.revision += 1;
      if (await redis.eval(commit, 2, key(id), activeKey, raw, JSON.stringify(state), pending(state) ? '1' : '0', id)) return result;
    }
    throw new TravelError('busy', 'Another update is in progress. Refresh and try again.', 409);
  }
  async active(limit?: number) {
    const redis = redisConnection();
    return limit === undefined ? redis.smembers(activeKey) : redis.srandmember(activeKey, limit);
  }
}
export const travelStore: StateStore = new RedisStateStore();
