import { travelStore } from './store';
export function travelRtmEnabled() { return Boolean(process.env.AGORA_CUSTOMER_ID && process.env.AGORA_CUSTOMER_SECRET && process.env.NEXT_PUBLIC_AGORA_APP_ID); }
export async function notifyTravelChange(id: string) {
  if (!travelRtmEnabled()) return false;
  try {
    const state = await travelStore.read(id);
    if (state.closed) return false;
    const auth = Buffer.from(process.env.AGORA_CUSTOMER_ID + ':' + process.env.AGORA_CUSTOMER_SECRET).toString('base64');
    const response = await fetch('https://api.agora.io/dev/v2/project/' + encodeURIComponent(process.env.NEXT_PUBLIC_AGORA_APP_ID!) + '/rtm/users/travel-server/channel_messages', {
      method: 'POST', redirect: 'error', headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_name: state.channel, payload: JSON.stringify({ object: 'travel.state_changed', sessionId: id, revision: state.revision }) }),
      signal: AbortSignal.timeout(4000),
    });
    return response.ok;
  } catch { return false; }
}
