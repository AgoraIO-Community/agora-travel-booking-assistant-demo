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
    tool('search', 'search_travel', 'Search Duffel test flights or cars. Flights support one or two seeded fictional adults only. Children are unsupported, so explain that limit and do not search when children are requested. Cars always use Duffel Test Drive\'s special sandbox location at coordinates -24.38, -128.32. Do not search an airport, city or flight destination for a car. Omit car location fields because caller-selected location overrides are rejected. No real traveler data.', {
      category: { type: 'string', enum: ['flight', 'car'] },
      criteria: {
        type: 'object',
        properties: {
          startDate: { ...string, description: 'Departure or car pickup date in YYYY-MM-DD format.' },
          endDate: { ...string, description: 'Return or car drop-off date in YYYY-MM-DD format. Required except for one-way flights.' },
          origin: { ...string, description: 'Flight origin IATA code. Do not use for cars.' },
          destination: { ...string, description: 'Flight destination IATA code. Do not use for cars.' },
          adults: { type: 'integer', enum: [1, 2] },
          children: { type: 'integer', minimum: 0, description: 'Number of children. Any value above zero is unsupported. Explain the limitation and do not search.' },
          pickupLocation: { ...string, description: 'Do not send. Cars always use the fixed Duffel sandbox location at -24.38, -128.32. Caller-selected airports and cities are rejected.' },
          dropoffLocation: { ...string, description: 'Do not send. Cars always use the fixed Duffel sandbox location at -24.38, -128.32. Caller-selected airports and cities are rejected.' },
          pickupTime: { ...string, description: 'Car pickup time on startDate. Use local 24-hour HH:mm only, e.g. 10:00.' },
          dropoffTime: { ...string, description: 'Car drop-off time on endDate. Use local 24-hour HH:mm only, e.g. 16:30.' },
        },
        required: ['startDate'],
        additionalProperties: false,
      },
    }),
    tool('select', 'select_travel_option', 'Select an exact result from the current get_travel_status response only when the traveler chooses it. Before calling, copy the current revision and searchGeneration from get_travel_status. Never reuse an offer from an older search. Never repeat a selection for a submitted booking. Car selection returns a fresh booking review including supplier policies. For other categories call prepare_travel_booking next. Never ask for consent before receiving a review.', { offerId: string, revision: { type: 'integer' }, searchGeneration: { type: 'integer' } }),
    tool('prepare', 'prepare_travel_booking', 'Prepare a missing or expired quote for the current selection. Before calling, copy the current revision and searchGeneration from get_travel_status. If either changed, read status again and use only the current selection. Briefly state dates, key terms, total and currency. When privacy policies are present, guide the traveler to check the box and click Confirm test booking on screen. Otherwise ask for explicit test-booking consent.', { revision: { type: 'integer' }, searchGeneration: { type: 'integer' } }),
    tool('book', 'confirm_travel_booking', 'Queue a reviewed test booking only after explicit consent to the current terms. Never call for a quote with privacy policies. The traveler submits those bookings on screen. Pending means processing.', { confirmationId: string }),
    tool('status', 'get_travel_status', 'Read current selections, review, receipts and operation status. Use once per screen update or explicit status request. Speak one short sentence about the outcome. Leave details on screen. Only report success for a completed operation with a provider reference.', {}),
    tool('cancel_prepare', 'prepare_travel_cancellation', 'Retrieve owned booking and show cancellation terms; does not cancel. Ask for separate explicit consent.', { bookingId: string }),
    tool('cancel', 'confirm_travel_cancellation', 'Queue cancellation only after explicit consent to the current cancellation review.', { confirmationId: string }),
  ];
}
