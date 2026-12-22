# Travel architecture

## Ownership

LandingPage retains token/invite bootstrap, RTM readiness, renewal and guarded stop. Each invite reserves an Agent UID for 12 minutes in Redis or locally when Redis is absent. The RTC/RTM token, session, transcript attribution and workspace messages share that UID. ConversationComponent retains RTC/toolkit ownership and supplies the adopted UIkit voice dock and current-turn captions. TravelWorkspace uses authenticated commands; it does not derive bookings from transcript text.

The existing official Next quickstart `app/api/invite-agent/route.ts` and Clinic `lib/agent-tools.ts`, `lib/clinic-events.ts` and click `sendText` path are the integration references. Agora uses managed HTTP tools with the existing STT → LLM → TTS pipeline, not a custom LLM server.

The start button enters the call with a choice of flights or rental cars. Each request card opens its search form in a new call. The Stays entry remains visible as a disabled item. The voice search schema excludes stays, and the shared service rejects new hotel requests while retaining receipt and cancellation support. The travel adapter exposes only selected public fields for flight legs and car pickup and return. Captions and history omit internal screen notifications.

## Data and execution

- `lib/travel/provider.ts`: fixed-origin Duffel test adapter, seeded identities, normalization and provider contract mapping.
- `lib/travel/session.ts`: signed role-scoped browser/tool capabilities. Tool credentials are never sent to the browser. The demo is not production authentication.
- `lib/travel/store.ts`: Redis atomic compare-and-set for whole session records plus a pending-session index in one Lua commit. Both keys use the same Redis hash tag. No write/dispatch gap exists: saving an operation atomically makes it visible to the worker.
- `lib/travel/service.ts`: authoritative search, selection, reviews, confirmation and reset. Quotes/references are session-owned. Browser and managed tools call the same handlers.
- `lib/travel/http.ts` schedules `after()` for a queued confirmation. The browser and tool routes share `lib/travel/worker.ts` with the cron route and optional `scripts/travel-worker.ts` process. A Redis lease fences concurrent attempts. Expired in-flight work goes directly to reconciliation.
- `lib/travel/events.ts`: versioned RTM invalidation; browser fetches sanitized snapshot. Reconnect/focus/manual recovery covers missed notifications without periodic polling; invalidations during an in-flight fetch are coalesced into a follow-up read. Provider internals never reach the model/browser.

The accepted operation returns pending immediately. Successful processing commits a provider result before notifying. Browser sends an APPEND context message asking the agent to read status; it never fabricates a spoken success. A network timeout after submission remains reconciling. Bounded provider metadata lookup can remain inconclusive; operator review may be necessary. Cars webhook delivery is not yet used; reconciliation queries provider status/list endpoints.

## Persistence and reset

Redis must use persistence and no eviction for unresolved operations. Active operations have no TTL. Terminal-only records expire 24 hours after their last state update. Browser/tool capabilities expire after an hour. The one-browser workflow has no cross-device login/history. Reset rejects unresolved operations, closes access and clears visible selections; provider records are not deleted/canceled by reset. Reconciliation is independent of browser presence.

The authenticated recovery route samples up to eight pending sessions per minute. It dispatches queued operations, skips active leases and rechecks uncertain writes through Duffel reads. A lost response can require manual review if the provider cannot identify the original operation. Redis failure blocks new mutations.

## Conversation behavior

The agent uses tools for every inventory, price and booking fact. Flight search accepts one or two seeded fictional adults and rejects children before reaching Duffel. Cars always use Duffel Test Drive's fixed sandbox coordinates `-24.38, -128.32`; caller-selected airports, cities and flight destinations are rejected. Each category is separately reviewed/confirmed; the itinerary is not an atomic package. For quotes with supplier privacy policies, the browser submits acceptance and confirmation together. The voice tool cannot supply acceptance. Selection and review tools bind to the current trip revision and search generation, and the service rejects older bindings or offer IDs. Only seeded fictional identities are sent. No live tickets/payments/flight changes are supported. Tool-unconfigured startup allows general planning only and explicitly denies booking capability.

## Deployment and validation

The official workflow sets the HTTPS tool origin. Vercel Cron supplies the bearer token from `CRON_SECRET`. Configure persistent Redis and stable secrets before deploying. Other hosts can use the same scheduled request or supervise [Dockerfile.worker](Dockerfile.worker). See [README](README.md) and [provider contracts](docs/travel-provider.md).

## Failure and diagnostic boundaries

Failed searches return to an explicit search-error state and publish the revised snapshot with the normalized provider failure code where available. Access denial gates only the denied category for that session. A stale failed search cannot replace a newer successful search, and stale selection/review commands cannot use an older result. Provider read failures never claim a booking may be processing; uncertain provider mutations remain a distinct outcome. An Agent error export without the original tool payload leaves the provider cause unknown.

Optional `TRAVEL_DIAGNOSTICS` logs only fixed trace metadata (action, request ID, revision, status, tool names/origin/model). It never logs request bodies, authorization or provider records. SDK wire regression tests verify tools survive preset serialization, but real model tool selection and callback reachability still require live evidence.
