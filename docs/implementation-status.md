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
