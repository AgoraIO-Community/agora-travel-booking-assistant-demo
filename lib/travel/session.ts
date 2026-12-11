import { createHmac, timingSafeEqual } from 'node:crypto';
import { TravelError } from './state';
export type SessionRole = 'browser' | 'tool';
function sign(value: string) {
  const secret = process.env.TRAVEL_SESSION_SECRET;
  if (!secret || secret.length < 32) throw new TravelError('configuration', 'TRAVEL_SESSION_SECRET must contain at least 32 characters.', 503);
  return createHmac('sha256', secret).update(value).digest('hex');
}
export function createTravelToken(id: string, role: SessionRole) {
  const payload = [id, role, Date.now() + 60 * 60 * 1000].join('.');
  return payload + '.' + sign(payload);
}
export function verifyTravelToken(token: string): { id: string; role: SessionRole } | null {
  const [id, role, expires, hash, extra] = token.split('.');
  if (extra || !id || !['browser', 'tool'].includes(role) || !/^\d+$/.test(expires) || Number(expires) < Date.now() || !/^[a-f0-9]{64}$/.test(hash || '')) return null;
  return timingSafeEqual(Buffer.from(sign([id, role, expires].join('.')), 'hex'), Buffer.from(hash, 'hex')) ? { id, role: role as SessionRole } : null;
}
