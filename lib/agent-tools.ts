import type { LlmTool } from 'agora-agents';
import { signDemoSessionToken } from './session-auth';

export interface ScenarioToolsOptions {
  baseUrl?: string;
  channelName?: string;
  requesterId?: string;
  secret?: string;
}

/**
 * Returns Agora synchronous HTTP tools when an HTTPS tool base URL and
 * participant session scope are provided; returns [] in conversation-only mode.
 */
export function getScenarioTools(options?: ScenarioToolsOptions): LlmTool[] {
  const rawBaseUrl = options?.baseUrl?.trim();
  const channelName = options?.channelName?.trim();
  const requesterId = options?.requesterId?.trim();

  if (
    !rawBaseUrl ||
    !rawBaseUrl.startsWith('https://') ||
    !channelName ||
    !requesterId
  ) {
    return [];
  }

  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const sessionToken = signDemoSessionToken({
    channelName,
    requesterId,
    secret: options?.secret,
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Demo-Session': sessionToken,
  };

  return [
    {
      type: 'function',
      function: {
        name: 'search_hotel_offers',
        description:
          'Search seeded sandbox lodging offers for Bar Harbor / Acadia by dates, party size, and optional max all-in USD budget. Also returns bundled airport options with unpriced transport.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            origin: {
              type: 'string',
              description: 'Traveler departure city or airport code, e.g. Boston (BOS)',
            },
            destination: {
              type: 'string',
              description: 'Destination city or park, e.g. Bar Harbor / Acadia, Maine',
            },
            checkIn: {
              type: 'string',
              description: 'Check-in date in YYYY-MM-DD format',
            },
            checkOut: {
              type: 'string',
              description: 'Check-out date in YYYY-MM-DD format',
            },
            guests: {
              type: 'integer',
              minimum: 1,
              maximum: 8,
              description: 'Total party size including adults, children, and infants',
            },
            maxBudgetUsd: {
              type: 'number',
              description: 'Optional maximum all-in stay budget in USD including 10% tax',
            },
          },
          required: ['checkIn', 'checkOut', 'guests'],
        },
      },
      server: {
        method: 'POST',
        url: `${baseUrl}/api/tools/search_hotel_offers`,
        headers,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          origin: '{{args.origin}}',
          destination: '{{args.destination}}',
          checkIn: '{{args.checkIn}}',
          checkOut: '{{args.checkOut}}',
          guests: '{{args.guests}}',
          maxBudgetUsd: '{{args.maxBudgetUsd}}',
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'refresh_offer',
        description:
          'Recheck supplier availability, refund terms, and current total price for an offer before booking. Returns a versioned quote and detects repricing.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            offerId: {
              type: 'string',
              description: 'Offer ID returned by search_hotel_offers (OFR-...)',
            },
          },
          required: ['offerId'],
        },
      },
      server: {
        method: 'POST',
        url: `${baseUrl}/api/tools/refresh_offer`,
        headers,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          offerId: '{{args.offerId}}',
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'book_demo_stay',
        description:
          'Confirm a sandbox hotel stay after the traveler explicitly approves the latest refreshed quote revision. Rejects stale revisions if repricing occurred.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            quoteId: {
              type: 'string',
              description: 'Quote ID returned by refresh_offer (QTE-...)',
            },
            approvedRevision: {
              type: 'integer',
              minimum: 1,
              description: 'Exact quote revision number approved by the traveler',
            },
            travelerName: {
              type: 'string',
              description: 'First name or guest label for the sandbox stay receipt',
            },
            confirmationId: {
              type: 'string',
              description: 'Idempotency key for this confirmation attempt',
            },
          },
          required: ['quoteId', 'approvedRevision', 'travelerName', 'confirmationId'],
        },
      },
      server: {
        method: 'POST',
        url: `${baseUrl}/api/tools/book_demo_stay`,
        headers,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          quoteId: '{{args.quoteId}}',
          approvedRevision: '{{args.approvedRevision}}',
          travelerName: '{{args.travelerName}}',
          confirmationId: '{{args.confirmationId}}',
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_travel_guidance',
        description:
          'Look up read-only Bar Harbor / Acadia airport and park guidance without room rates or live availability.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: {
            query: {
              type: 'string',
              description: 'Travel planning question or topic, e.g. BHB vs BGR airport',
            },
          },
          required: ['query'],
        },
      },
      server: {
        method: 'POST',
        url: `${baseUrl}/api/tools/search_travel_guidance`,
        headers,
        timeout_ms: 10000,
        body: {
          toolCallId: '{{tool_call_id}}',
          query: '{{args.query}}',
        },
      },
    },
  ];
}
