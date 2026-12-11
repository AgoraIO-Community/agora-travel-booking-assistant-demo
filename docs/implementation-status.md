# Travel implementation status

This feature branch implements Duffel test-mode Flights, Stay and Car, Redis-backed operation state and durable dispatch, a separately supervised booking worker, managed Agora HTTP tools, and a shared voice/click trip workspace. It is ready for integration review, not a claim of live acceptance or deployment readiness.

## Verified

- Repository non-build checks passed: doctor, template, lint, TypeScript, mocked API/startup, transcript, feedback, signal, inspection and scenario checks.
- Mocked travel/provider tests passed for category payloads, test-token enforcement, quote changes, consent, duplicate requests, uncertainty/reconciliation, reset and private-data redaction.
- Production webpack build passed (`pnpm exec next build --webpack`). Default Turbopack build hit an environment process/port binding restriction (`EPERM`), including an escalated retry.
- Desktop and mobile direct-entry layouts were inspected; microphone/booking actions were not executed during this inspection.

## Required before live acceptance

1. Configure a Duffel test token with Flights, Stays and Cars access.
2. Run persistent Redis and the worker; verify real atomic concurrent claims, restart recovery and retention. Redis was not running in the implementation environment.
3. Exercise all three sandbox booking flows, supported cancellation, changed/unavailable quotes and mixed-success itinerary outcomes.
4. Validate actual speech → tool → provider → model/UI, browser clicks → agent context, RTM recovery and provider-result screens on desktop/mobile.
5. Verify worker hosting and shared environment. A Next/Vercel app without the supervised worker cannot process queued bookings.

Cars uncertain outcomes currently use provider retrieval/list reconciliation, not signed Duffel webhook ingestion. Bounded metadata scanning can remain inconclusive; it never authorizes repeating a possibly successful booking. Public production authentication/abuse controls remain outside this test recipe.

No live bookings or deployments were performed during implementation. See [setup](../README.md), [architecture](../ARCHITECTURE.md) and [provider contract sources](travel-provider.md).

## PR feedback follow-up — December 11, 2026

At head `d313305`, the reviewer reported successful browser flight and car bookings independently matched in Duffel, using local Redis and the worker. The same run found no voice search callbacks, mismatched spoken/browser results, and a Stay account-access denial. This is reviewer-provided integration evidence, not a new live run by this patch. [Review evidence](https://github.com/AgoraIO-Community/agora-travel-booking-assistant-demo/pull/4#issuecomment-7616001599).

This follow-up normalizes search failures, gates denied categories within the session, clears failed searches from the searching state, and returns/publishes failure snapshots. It replaces periodic state polling with RTM plus reconnect/focus/manual recovery and coalesces push invalidations received during a fetch. Redacted diagnostics trace configured tools, callbacks, result revisions and browser context transport.

New checks passed with Node 24.24.0:
- Actual SDK final start-payload serialization with intercepted HTTP: all seven tools, enabled flags, tool-aware prompt, callback origin, nested criteria and scoped credentials survive SDK presets.
- Handler search-denial/timeouts, session category gating, browser/tool status parity, safe traces and stale-search/refresh-queue regressions.
- Real isolated Redis 7.4.2: concurrent confirmations and worker claims, single cancellation dispatch, pending index/TTL, and expired-worker reconciliation with a new store instance. Duffel was mocked. Redis persistence was disabled for this test; process-restart durability is not claimed.
- Doctor (workspace pnpm 9.15.9 wrapper), template, API/token, unconfigured conversation, scenario, feedback/signal/inspection checks, TypeScript and lint.
- Webpack production build passed. Its standalone output was served locally; synthetic Stay access-denied snapshots were inspected at desktop 1440×1000 and mobile 390×844. No horizontal overflow at mobile width; no voice start or provider call. Browser and server were stopped.

The voice root cause is still unproven. Serialization checks do not prove the live model selected tools or Agora reached the callback. Do not mark voice acceptance complete until public callback/Agora diagnostic evidence identifies the failure and a real session succeeds. Stay still needs an enabled account; provider-backed cancellation and crash/recovery acceptance remain separate from mocked Redis checks.
