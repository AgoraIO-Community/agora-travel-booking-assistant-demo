# Agora Travel Booking Assistant Demo

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A voice-and-click trip workspace for **Flights + Cars** using Duffel test APIs. No real ticket, hotel room, rental or charge is created. Redis tracks pending operations for recovery. Check that your Duffel account has access to each category before deployment.

## What you can do

Search and compare sandbox options, refresh a quote, explicitly confirm an individual test booking, inspect its receipt and request supported cancellation. Flights support one or two seeded fictional adults and do not support children. Rental cars always use Duffel Test Drive's special sandbox location at coordinates `-24.38, -128.32`, visibly labeled, rather than a city or airport destination. Prices/schedules are test data. No real identities, payments, trains, activities, cross-device accounts or flight changes.

The tool returns pending promptly. Next.js calls Duffel after sending the response, stores the result in Redis and notifies the UI through RTM. An uncertain response stays “Checking result” rather than falsely becoming a failed or confirmed booking. Voice and clicks use the same state. Reset closes this test session after operations resolve; it does not cancel provider bookings.

## Run locally

From a parent directory, sign in with the Agora CLI and run `agora init my-app --recipe agora-travel-booking-assistant-demo`, then `cd my-app`. Use `--project <project-id>` to select an existing project. Keep the generated `.env.local` and complete the configuration below.

Use Node.js 24 and pnpm 9.15.9. Preserve existing `.env.local` credentials.

```bash
pnpm install --frozen-lockfile
# Only when .env.local does not already exist:
cp -n env.local.example .env.local
pnpm run setup:secrets
```

The first local install records its start time in `.agora-demo-install-time`. pnpm writes it before dependency resolution. With `npm install`, the install script reads the npm process start time when available. Reinstalling preserves the original value.

Configure the actual values privately using [env.local.example](env.local.example):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_AGORA_APP_ID` | Public Agora project ID |
| `NEXT_AGORA_APP_CERTIFICATE` | Server-side Agora certificate |
| `DUFFEL_ACCESS_TOKEN` | Server-only `duffel_test_` token; live credentials are rejected |
| `REDIS_URL` | Persistent Redis with no eviction, shared by the app and recovery job |
| `TRAVEL_DIAGNOSTICS` | Optional `true` enables redacted startup/callback/result trace events; no payloads or secrets |
| `TRAVEL_SESSION_SECRET` | Stable signing secret of at least 32 characters |
| `CRON_SECRET` | Independent random bearer secret for scheduled recovery |
| `AGENT_TOOL_SERVER_URL` | Public HTTPS app origin; use ngrok for local tool callbacks |
| `AGORA_CUSTOMER_ID`, `AGORA_CUSTOMER_SECRET` | Server RTM publish credentials for automatic updates; without them use Refresh |

Request access to [Duffel Cars](https://duffel.com/docs/guides/getting-started-with-cars) in addition to Flights. Missing provider access fails honestly; there is no automatic fake inventory fallback.

Start Redis with persistence and no eviction for operation records. For a local Docker installation:

```bash
docker run --name travel-demo-redis -p 127.0.0.1:6379:6379 -v travel-demo-redis:/data redis:7-alpine redis-server --appendonly yes --maxmemory-policy noeviction
```

Start the app.

```bash
pnpm run doctor
pnpm run dev
```

Expose the app through `ngrok http 3000`, put its HTTPS origin in `AGENT_TOOL_SERVER_URL`, and restart the app. Open the page, start the assistant and try “Find a test flight from JFK to LAX in two weeks.” Then try a rental car. If a quote includes supplier privacy policies, review them, check the box if you agree and click **Confirm test booking** on screen. Other quotes can also be confirmed by voice.

## Deployment

Deploy the Next.js app with the variables above. The official GitHub Actions workflow supplies `AGENT_TOOL_SERVER_URL` from the production origin. For other deployments, set it to your public HTTPS origin. Run `pnpm run setup:secrets` to fill missing secrets in `.env.local`. Configure independent, stable values for `TRAVEL_SESSION_SECRET` and `CRON_SECRET` in Vercel Production.

Next.js `after()` starts each queued booking or cancellation. Vercel Cron calls `GET /api/travel/recover` every minute in production with `Authorization: Bearer <CRON_SECRET>`. Use a plan that supports one-minute schedules. On other hosts, schedule the same authenticated request or run `pnpm run worker` with shared Redis and Duffel settings using [Dockerfile.worker](Dockerfile.worker).

## Verification and limits

See [implementation status and remaining live gates](docs/implementation-status.md).

`pnpm run verify` runs repository checks, mocked provider/state contracts and the production build. `pnpm run verify:travel` runs focused mocked tests without provider requests. `pnpm run verify:docker` checks the existing app container separately. Real Duffel sandbox access, actual speech/tool callbacks, RTM, recovery and desktop/mobile interaction require separate acceptance evidence. Do not interpret mocked tests as a live booking test.

## Customize and FAQ

- Agent prompt: `lib/agent-config.ts`; models/voice: `lib/runtime-profile.ts`.
- Provider contracts: [docs/travel-provider.md](docs/travel-provider.md); app state/worker: `lib/travel/`.
- UI: `components/TravelWorkspace.tsx`; managed HTTP tools: `lib/agent-tools.ts`.
- Pending is not success. Refresh status; do not submit another booking after a timeout.
- Redis owns session/operation records; Duffel owns reservations. Terminal session records expire after 24 hours; unresolved records do not expire automatically.
- Account/provider retention is external. This recipe has no production login, public abuse controls or real payment flow.

[Implementation recipe](RECIPE.md) · [Agent guide](AGENTS.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [License](LICENSE)

The existing source-adopted UIkit components, Inspector, Build, feedback and ten-minute session controls remain. The published npm creator and hosted main demo may differ from this branch; see [maintainer release guidance](https://github.com/AgoraIO-Community/agora-travel-booking-assistant-demo/blob/main/docs/npm-release.md).

## Troubleshooting voice and provider access

Stays is disabled in the interface and voice tools. New hotel requests are blocked before reaching Duffel. A provider access denial for another category disables that category for the current session. Other categories remain usable. No simulated inventory replaces a provider error. If a traveler asks for children, the assistant explains that only one or two seeded fictional adults are supported and stops before searching. Car searches reject caller-selected airports, cities and flight destinations because only the fixed Duffel sandbox location is searchable.

RTM triggers state refreshes. Reconnect, page focus and the Refresh button recover missed updates; there is no periodic snapshot polling. If server RTM publishing is not configured, the page explicitly asks you to use Refresh for pending bookings.

Set `TRAVEL_DIAGNOSTICS=true` temporarily to see the configured tool names/origin and redacted callback stages in server logs. Selection and review tools require the current trip revision and search generation, and reject older results. The browser console records `context_send` and `context_transport_accepted` with the trip revision, not the message text. Transport acceptance does not prove the model read it: look for a subsequent tool `status` callback and matching result revision. No callback at all requires inspecting the Agora session/tool execution and public HTTPS tunnel; provider success from a browser request alone does not prove the voice callback path. An exported Agent error without a tool payload does not establish the provider cause.

`pnpm run verify:travel` now checks the actual SDK's configured start payload through an intercepted HTTP transport, action-aware route errors, category access gating and shared browser/tool state. For isolated Redis checks, run `REDIS_URL=redis://127.0.0.1:6379/1 TRAVEL_REDIS_TEST=true pnpm run test:travel:redis`. This creates/removes only its temporary records and tests concurrent claims and expired-worker recovery with a mocked provider. It does not prove Redis process durability or live voice execution.

## Embedded preview

Serve the parent page and demo over HTTPS. Delegate microphone access with `allow="microphone"` on the iframe and permit the demo origin in the parent Permissions Policy. Allow a user gesture before voice starts. End voice before closing the preview. Navigation also requests a best-effort agent stop. If microphone access is blocked, open the demo in a new tab. Browser storage may be partitioned by the embedding site.
