# Travel booking recipe

## 1. Outcome

Build an Agora voice-and-click assistant for Flights and Cars through Duffel test APIs. Stays is disabled for new requests. Every category uses search → selection → refreshed review → explicit consent → asynchronous booking → provider receipt. No real travel or charge occurs.

## 2. Dependencies

Node.js 24, pnpm 9.15.9, Agora Conversational AI, Duffel test token with Flights/Cars access, persistent Redis and scheduled recovery. See [README](README.md) for exact configuration and commands.

## 3. Configure

From a parent directory, sign in with the Agora CLI and run `agora init my-app --recipe agora-travel-booking-assistant-demo`, then `cd my-app`. Use `--project <project-id>` to select an existing project. Keep the generated `.env.local` and complete the configuration below.

Preserve `.env.local`; use `env.local.example`. Set Agora credentials, `DUFFEL_ACCESS_TOKEN`, `REDIS_URL`, `TRAVEL_SESSION_SECRET`, `CRON_SECRET`, and public HTTPS `AGENT_TOOL_SERVER_URL`. Set `AGORA_CUSTOMER_ID` and `AGORA_CUSTOMER_SECRET` for automatic RTM updates. Without them, use Refresh to check the result. Keep all provider/worker secrets server-side. Do not use live Duffel credentials.

## 4. Run

Install with `pnpm install --frozen-lockfile`. Start Redis, run `pnpm run setup:secrets`, `pnpm run doctor` and `pnpm run dev`. Configure a public HTTPS origin for callbacks. Next.js dispatches committed operations with `after()`. Vercel Cron checks the Redis pending index every minute in production.

## 5. Follow the tool flow

`search_travel` returns exact options. Flight searches support one or two seeded fictional adults and reject children before searching. Car searches always use Duffel Test Drive's fixed sandbox location at `-24.38, -128.32` and reject caller-selected locations. Before `select_travel_option` or `prepare_travel_booking`, call `get_travel_status` and send its current revision and search generation so older results cannot be reused. Selection refreshes the quote for car rentals. Use `prepare_travel_booking` to obtain or refresh a review. When the quote includes supplier privacy policies, the traveler checks the box and clicks **Confirm test booking** on screen. For other quotes, `confirm_travel_booking` can queue work after explicit voice confirmation. `get_travel_status` returns the authoritative result. Cancellation has a separate prepare/confirm flow. All provider data remains server-owned; inspect [architecture](ARCHITECTURE.md).

## 6. Connect the UI

The browser uses the same command handlers and signed browser scope. After committing a click it sends the server-generated context through toolkit sendText TEXT/APPEND. RTM announces changed revisions; browser refreshes sanitized state. Reconnect, focus and explicit Refresh recover missed events without periodic polling. Category cards use fixed templates, not generated HTML. Full-current-turn captions remain secondary to the trip workspace.

## 7. Verify

Run `pnpm run verify` and targeted `pnpm run verify:travel`. Capture live sandbox and voice evidence separately. Cover all categories, changed quotes, duplicate requests, crashed worker, ambiguous provider outcomes, mixed-success itinerary, policy acceptance and reset with pending work. No simulated fixture response may silently replace a provider failure.

## 8. Extend

Replace provider/storage boundaries without moving authority into the browser. Document actual airline/hotel/car restrictions. Trains, attractions, real payment, accounts and flight changes are outside this version. Public deployment needs abuse controls. Preserve [third-party attribution](THIRD_PARTY_NOTICES.md), shared UIkit and token/RTC/RTM ownership.

Provider access failures are shown per category and never imply a pending booking after a search. Use `TRAVEL_DIAGNOSTICS=true` for redacted startup/callback traces; see the README troubleshooting section. Configured SDK serialization and route failures are covered by `verify:travel`; isolated Redis concurrency/recovery is covered by the opt-in `test:travel:redis` command. Live speech and provider acceptance remain separate.
