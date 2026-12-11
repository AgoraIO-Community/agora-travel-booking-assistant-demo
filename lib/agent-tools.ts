import type { LlmTool } from 'agora-agents';
export function getAgentToolServerUrl(): string | undefined {
  const value = process.env.AGENT_TOOL_SERVER_URL?.trim();
  if (!value) return undefined;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') throw new Error('AGENT_TOOL_SERVER_URL must be an HTTPS origin without a path or credentials.');
  return url.origin;
}
export function getScenarioTools(origin?: string, token?: string): LlmTool[] {
  if (!origin || !token) return [];
  const string = { type: 'string' };
  function tool(action: string, name: string, description: string, properties: Record<string, unknown>): LlmTool {
    const keys = Object.keys(properties);
    return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required: keys, additionalProperties: false } }, server: { method: 'POST', url: new URL('/api/travel-tools', origin).href, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: { action, ...Object.fromEntries(keys.map(key => [key, '{{args.' + key + '}}'])) } } };
  }
  return [
    tool('search', 'search_travel', 'Search Duffel test flights, stays or cars. Stays and cars use explicitly labeled provider test locations. Only seeded fictional adults; no real traveler data.', { category: { type: 'string', enum: ['flight', 'stay', 'car'] }, criteria: { type: 'object', properties: { startDate: string, endDate: string, origin: { ...string, description: 'Flight origin IATA code' }, destination: { ...string, description: 'Flight destination IATA code' }, adults: { type: 'integer', enum: [1, 2] }, pickupTime: string, dropoffTime: string }, required: ['startDate'], additionalProperties: false } }),
    tool('select', 'select_travel_option', 'Select an exact result ID. This does not book; prepare a review next.', { offerId: string }),
    tool('prepare', 'prepare_travel_booking', 'Refresh the selected quote and show full terms. Read back category, dates, details, total/currency and test-only nature, then wait for explicit consent. Changed terms require new consent.', {}),
    tool('book', 'confirm_travel_booking', 'Queue the current reviewed test booking ONLY after explicit consent. Return pending is not success. Supplier privacy policies must be independently accepted on screen; do not accept them for the user.', { confirmationId: string, acceptedPolicies: { type: 'boolean', description: 'False for voice calls. Policy acceptance is performed privately on screen.' } }),
    tool('status', 'get_travel_status', 'Read current selections, review, receipts and operation status. Use after screen updates or pending booking. Do not announce success unless completed with a provider reference. Do not poll in a tight loop.', {}),
    tool('cancel_prepare', 'prepare_travel_cancellation', 'Retrieve owned booking and show cancellation terms; does not cancel. Ask for separate explicit consent.', { bookingId: string }),
    tool('cancel', 'confirm_travel_cancellation', 'Queue cancellation only after explicit consent to the current cancellation review.', { confirmationId: string }),
  ];
}
