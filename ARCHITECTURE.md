# Travel architecture

## Ownership

LandingPage retains token/invite bootstrap, RTM readiness, renewal and guarded stop. ConversationComponent retains RTC/toolkit ownership and supplies the adopted UIkit voice dock and current-turn captions. TravelWorkspace uses authenticated commands; it does not derive bookings from transcript text.

The existing official Next quickstart `app/api/invite-agent/route.ts` and Clinic `lib/agent-tools.ts`, `lib/clinic-events.ts` and click `sendText` path are the integration references. Agora uses managed HTTP tools with the existing STT → LLM → TTS pipeline, not a custom LLM server.

## Data and execution

- `lib/travel/provider.ts`: fixed-origin Duffel test adapter, seeded identities, normalization and provider contract mapping.
- `lib/travel/session.ts`: signed role-scoped browser/tool capabilities. Tool credentials are never sent to the browser. The demo is not production authentication.
- `lib/travel/store.ts`: Redis atomic compare-and-set for whole session records plus a pending-session index in one Lua commit. Both keys use the same Redis hash tag. No write/dispatch gap exists: saving an operation atomically makes it visible to the worker.
- `lib/travel/service.ts`: authoritative search, selection, reviews, confirmation and reset. Quotes/references are session-owned. Browser and managed tools call the same handlers.
- `scripts/travel-worker.ts`: separately supervised process reads durable Redis dispatch records. `lib/travel/worker.ts` claims work with a lease/fencing token. Expired running work becomes reconciling rather than another create request.
- `lib/travel/events.ts`: versioned RTM invalidation; browser fetches sanitized snapshot. Reconnect/focus/manual recovery covers missed notifications without periodic polling; invalidations during an in-flight fetch are coalesced into a follow-up read. Provider internals never reach the model/browser.

The accepted operation returns pending immediately. Worker success commits a provider result before notifying. Browser sends an APPEND context message asking the agent to read status; it never fabricates a spoken success. A network timeout after submission remains reconciling. Bounded provider metadata lookup can remain inconclusive; operator review may be necessary. Cars webhook delivery is not yet used; reconciliation queries provider status/list endpoints.

## Persistence and reset

Redis must use persistence and no eviction for unresolved operations. Active operations have no TTL. Terminal-only records expire 24 hours after their last state update. Browser/tool capabilities expire after an hour. The one-browser workflow has no cross-device login/history. Reset rejects unresolved operations, closes access and clears visible selections; provider records are not deleted/canceled by reset. Worker reconciliation is independent of browser presence.

Run one supervised worker initially. Redis claims prevent concurrent dispatch, but at-least-once infrastructure cannot guarantee exactly-once external side effects: unknown writes must be reconciled and never blindly retried. Redis failure blocks mutations. A readiness heartbeat prevents knowingly queuing work with no worker; it is not proof that every external provider is healthy.

## Conversation behavior

The agent uses tools for every inventory, price and booking fact. Each category is separately reviewed/confirmed; the itinerary is not an atomic package. Supplier privacy policies require explicit on-screen acceptance. Only seeded fictional identities are sent. No live tickets/payments/flight changes are supported. Tool-unconfigured startup allows general planning only and explicitly denies booking capability.

## Deployment and validation

Next can run on Vercel; the persistent worker runs separately using Dockerfile.worker and shared Redis. No managed-service provisioning is included. Test mode is enforced server-side. Public demos still need abuse controls beyond this recipe's session tokens. See [README](README.md), [provider contracts](docs/travel-provider.md) and [recipe](RECIPE.md). Automated tests are fixture-backed; live access, speech and real callbacks are separate gates.

## Failure and diagnostic boundaries

Failed searches return to an explicit search-error state and publish the revised snapshot. Access denial gates only the denied category for that session. A stale failed search cannot replace a newer successful search. Provider read failures never claim a booking may be processing; uncertain provider mutations remain a distinct outcome.

Optional `TRAVEL_DIAGNOSTICS` logs only fixed trace metadata (action, request ID, revision, status, tool names/origin/model). It never logs request bodies, authorization or provider records. SDK wire regression tests verify tools survive preset serialization, but real model tool selection and callback reachability still require live evidence.
