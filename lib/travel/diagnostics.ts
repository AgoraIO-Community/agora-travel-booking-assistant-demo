/** Deliberately excludes tokens, payloads, traveler data, channels and provider records. */
export function travelTrace(event: string, fields: {
  requestId?: string; source?: 'browser' | 'tool'; action?: string;
  revision?: number; ok?: boolean; code?: string; toolNames?: string[];
  toolOrigin?: string; model?: string; enabled?: boolean;
} = {}) {
  if (process.env.TRAVEL_DIAGNOSTICS !== 'true') return;
  console.info('[travel]', event, fields);
}
