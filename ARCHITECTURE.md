# Travel Booking Assistant Architecture

## Components

TravelWorkspace uses /api/workspace to access lib/travel-store.ts. The existing Agora RTC/RTM path handles audio and transcripts. Signed /api/tools callbacks use the same store.

## Session time limit

LandingPage enforces a ten-minute browser session deadline from successful startup. It reuses the manual stop flow, checks wall time every second and on focus/visibility changes, and retries failed stops every five seconds. Successful stop retains the transcript and shows a timeout notice; starting again resets the deadline. Effect cleanup removes the timer/listeners. This is not a server-side usage cap: closed pages, suspended devices and network failures can delay Agent shutdown.

The conversation header shows a small, muted countdown (10:00 left) immediately before the connection status. The last minute is highlighted, with an automatic-stop notice for screen readers. At the deadline the timer stays at 00:00 until stopping succeeds. Screen readers do not announce every tick.

## Start and stop

The page requests an RTC/RTM token and starts the managed Agent using requester_id and channel_name. RTM is ready before the RTC conversation component mounts. End conversation stops the Agent, logs out RTM and unmounts hook-owned media. No customer, shopping, follow-up or event session participates in startup.

## State

The browser keeps the current-call transcript and Inspector state in memory. SQLite keeps seeded Sandbox business state on disk. A signed HttpOnly browser cookie scopes workspace reads and writes and supplies the same participant scope to signed voice tools. This is demo session isolation.

## Ownership and invariants

LandingPage owns bootstrap and RTM. ConversationComponent owns RTC/toolkit subscriptions and uses the StrictMode guard. Preserve local-user UID normalization and interrupted turns. Token, invite and stop routes own privileged operations. lib/agent-tools.ts registers the scoped HTTP tools for an HTTPS callback origin.

## Deployment

Use Node.js 24 and pnpm 9.15.9. Set `SCENARIO_DB_PATH` to a writable persistent volume path when deploying durable Sandbox records. Set `SCENARIO_TOOL_BASE_URL` to a reachable HTTPS origin serving the same workspace state for hosted agent tools. Local HTTP still supports form actions.

Keep `NEXT_AGORA_APP_CERTIFICATE` and optional `SCENARIO_SESSION_SECRET` server-side. Hosted voice and tool execution require end-to-end verification.

## Usage FAQ ownership

`components/ScenarioFaq.tsx` owns static usage answers; `styles/faq.css` owns disclosure styling, scrolling and transitions. Its header trigger and content share a Radix Dialog root in `LandingPage`. Dialog handles focus trapping, Escape/backdrop dismissal and returning focus to the trigger. FAQ has no session or business API calls.



## Conversation behavior

Edit a Bar Harbor or Acadia trip brief, compare seeded lodging offers and refresh the selected offer before confirming. A price change requires fresh review. Successful confirmation saves a Sandbox reservation. Airport guidance is separate and transport remains unpriced.

The HTTPS tool path reports successful saves from server results. On local HTTP, use the browser workspace to perform Sandbox actions.

## Token lifetime compatibility

Browser RTC/RTM tokens and server-side Agent/REST tokens use the shared ten-minute `TOKEN_LIFETIME_SECONDS` duration. Token builders take durations, not Unix expiry timestamps. Keep the App Certificate and ConvoAI-capable REST tokens on the server.

The Agent start/stop routes explicitly mint tokens with `ConvoAITokenBuilder.buildToken` and pass the supported SDK `authToken` / session `token` options. This avoids the `agora-agents` 2.14.0 / `agora-token` 2.0.7 positional-argument mismatch: the SDK helper otherwise treats publisher role `1` as a one-second token lifetime. Do not patch installed dependencies or add blanket overrides. `verify:api` exercises the real SDK serialization with intercepted network transport, decodes and verifies actual signed tokens, and checks a 600-second lifetime for browser, REST start, Agent RTC/RTM and REST stop tokens. Revisit the explicit-token compatibility path only after an upstream SDK correction passes this regression and live acceptance.

## Lint dependency security compatibility

The registry audit reports GHSA-g3hv-75wg-m249 in minimatch 10.2.6, including the latest typescript-estree 8.72.2 dependency range. A parent-scoped pnpm override selects minimatch 11.0.1 only for `@typescript-eslint/typescript-estree>minimatch`; it does not replace unrelated consumers. Node.js 24 satisfies its runtime requirement, and the caller uses the retained CommonJS `minimatch` function with `dot: true`. Recheck and remove this compatibility override when the upstream dependency range includes a patched version. Run the complete verification suite and an official-registry audit after lockfile updates.
