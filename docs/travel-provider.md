# Duffel adapter contracts

Reviewed against official Duffel v2 documentation on December 10, 2026. The adapter is `lib/travel/provider.ts`; shared types are `lib/travel/types.ts`. This mapping is implementation evidence, not proof that a configured account can book all three categories. No real provider calls were made while implementing the adapter.

## Common behavior

Only `duffel_test_` tokens are accepted, including at dispatch. The origin is fixed to `https://api.duffel.com`, redirects are rejected and tokens never appear in responses. Requests use the `Duffel-Version: v2` header and `data` envelope. Provider responses are reduced to a display projection; `providerData` is internal and must never be serialized to the model/browser.

Mutation requests allow 135 seconds. Timeout, network failure, unreadable mutation response, 202 and server errors produce `ProviderError.uncertain=true`. The worker must reconcile the original operation rather than retry creation. No undocumented idempotency header is sent. Confirmations and deduplication remain application responsibilities. Search errors never return invented inventory.

## Flight endpoints

| Action | Endpoint |
| --- | --- |
| Search | `POST /air/offer_requests` |
| Refresh | `GET /air/offers/{id}` |
| Book | `POST /air/orders` |
| Retrieve | `GET /air/orders/{id}` |
| Reconcile | `GET /air/orders?offer_id=…&limit=100` |
| Cancellation review | `POST /air/order_cancellations` |
| Confirm cancellation | `POST /air/order_cancellations/{id}/actions/confirm` |

Search permits one or two adult fixtures and rejects children before reaching Duffel. It only exposes Duffel Airways offers. Passenger IDs come from the refreshed offer. Instant orders use test balance payment with server-derived amount/currency. A pre-submit refresh rejects changed itinerary/price/terms. Confirmed flight orders must explicitly report `live_mode:false`.

Sources: [offer requests](https://duffel.com/docs/api/offer-requests), [offers](https://duffel.com/docs/api/offers), [orders](https://duffel.com/docs/api/orders), [cancellations](https://duffel.com/docs/api/order-cancellations), [response handling](https://duffel.com/docs/api/overview/response-handling).

## Stay endpoints

| Action | Endpoint |
| --- | --- |
| Search | `POST /stays/search` |
| Complete rates | `POST /stays/search_results/{id}/actions/fetch_all_rates` |
| Quote | `POST /stays/quotes` with `rate_id` |
| Refresh quote | `GET /stays/quotes/{id}` |
| Book | `POST /stays/bookings` |
| Retrieve | `GET /stays/bookings/{id}` |
| Cancel | `POST /stays/bookings/{id}/actions/cancel` |
| Reconcile | `GET /stays/bookings?limit=100` |

One room, one/two adult fixtures. Search retrieves complete rates for up to three properties, then exposes up to twelve room/rate choices that support balance and do not require loyalty membership. There is no invented second rate quote. The selected provider quote is refreshed and compared before booking. Omit `payment` for balance bookings. Required booking contacts use reserved example data. Property fees and cancellation timelines are displayed when supplied; unknown amounts remain unknown.

Sources: [search](https://duffel.com/docs/api/v2/search/stays-search), [complete rates](https://duffel.com/docs/api/v2/search-result/fetch-all-rates), [quotes](https://duffel.com/docs/api/v2/quotes/create-quote), [bookings](https://duffel.com/docs/api/v2/bookings/create-booking).

## Car endpoints

| Action | Endpoint |
| --- | --- |
| Search | `POST /cars/search` |
| Quote | `POST /cars/quotes` with `rate_id` |
| Book | `POST /cars/bookings` |
| Retrieve | `GET /cars/bookings/{id}` |
| Cancel | `POST /cars/bookings/{id}/actions/cancel` |
| Reconcile | `GET /cars/bookings?limit=100` |

Expose only Duffel Test Drive postpaid rates at the fixed test coordinates `-24.38, -128.32`, which need no card. Caller-selected cities, airports and flight destinations are rejected. Seeded driver date of birth matches the age used in search. The API reference defines `driver` as an object; it takes precedence over the guide's array example. Quote privacy policies are returned separately in `privacyPolicies` and must receive independent user acceptance in the application before confirmation. Dates/times use supplier-local semantics.

Sources: [search](https://duffel.com/docs/api/v2/cars-search), [quotes](https://duffel.com/docs/api/v2/cars-quotes), [bookings](https://duffel.com/docs/api/v2/cars-bookings), [test scenarios](https://duffel.com/docs/guides/testing-your-cars-integration-with-duffel-test-drive).

## Deliberate limitations and runtime gates

- Stays and Cars must be enabled on the account. They use documented test coordinates `-24.38, -128.32`. The UI must call these special test locations, not inventory for a U.S. destination.
- Stay/Car cancellation is direct at the provider. The application's short-lived review is not a provider-issued refund quote. It states that the refund is not quoted and rechecks the booking before submitting.
- Create reconciliation scans at most 100 records and matches `metadata.demo_operation`; Flight additionally matches offer ID. No match is inconclusive, never permission to rebook. Lists stay server-side. High-volume deployments need pagination/event indexing.
- Cars documents uncertain outcomes resolved by webhooks. This adapter reconciles by listing/status and leaves unresolved results unknown. Signed webhook ingestion is not implemented in this file; no webhook-authentication claim is made.
- The caller must enforce session ownership before invoking retrieval/cancel and protect confirmation/operation identities. Provider IDs alone are not authorization.
- The application must preserve review, consent and uncertain-operation records through reset/restart. The adapter cannot enforce those cross-request guarantees.

## Verification

`node --import tsx scripts/verify-travel-provider.ts` runs injected-fetch contract tests. They exercise payloads for all three categories, live-token rejection, invalid dates, expired/changed quotes, uncertain mutation responses and ownership correlation. These mocked checks do not prove real Duffel account access or Agora voice delivery.
