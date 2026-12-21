import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { travelStore, type StateStore } from '../lib/travel/store';
import { initialState, type TravelState } from '../lib/travel/state';
import { createTravelToken, verifyTravelToken } from '../lib/travel/session';
import { DuffelProvider, ProviderError } from '../lib/travel/provider';
import { travelFailure } from '../lib/travel/errors';
import { createRefreshQueue } from '../lib/travel/refresh-queue';
import { TravelService } from '../lib/travel/service';
import { travelTrace } from '../lib/travel/diagnostics';

class TestStore implements StateStore {
  states = new Map<string, TravelState>();
  async create(s: TravelState) { this.states.set(s.id, structuredClone(s)); }
  async read(id: string) { const s = this.states.get(id); assert.ok(s); return structuredClone(s); }
  async update<T>(id: string, change: (s: TravelState) => T) { const s = await this.read(id); const value = change(s); s.revision++; this.states.set(id, s); return value; }
  async active() { return [...this.states.keys()]; }
}

async function main() {
  const previousEnv = process.env;
  process.env = { ...previousEnv, NEXT_PUBLIC_AGORA_APP_ID: '0123456789abcdef0123456789abcdef',
    NEXT_AGORA_APP_CERTIFICATE: 'fedcba9876543210fedcba9876543210',
    AGENT_TOOL_SERVER_URL: 'https://tools.example.test', DUFFEL_ACCESS_TOKEN: 'duffel_test_fixture',
    TRAVEL_SESSION_SECRET: 'test-only-secret-of-at-least-thirty-two-characters', TRAVEL_DIAGNOSTICS: 'false' };
  delete process.env.AGORA_CUSTOMER_ID;
  delete process.env.AGORA_CUSTOMER_SECRET;
  delete process.env.REDIS_URL;
  const originalStore = { create: travelStore.create, read: travelStore.read, update: travelStore.update, active: travelStore.active };
  const store = new TestStore();
  Object.assign(travelStore, { create: store.create.bind(store), read: store.read.bind(store), update: store.update.bind(store) });
  const originalFetch = globalThis.fetch;
  const originalSearch = DuffelProvider.prototype.search;
  const originalBook = DuffelProvider.prototype.book;
  const startDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const endDate = new Date(Date.now() + 18 * 86400000).toISOString().slice(0, 10);
  try {
    // Intercept the final HTTP transport, not Agent.createSession: exercises SDK presets + wire serialization.
    let joins = 0;
    globalThis.fetch = async (input, init) => {
      assert.match(String(input), /\/join(?:\?|$)/);
      const body = JSON.parse(String(init?.body));
      const p = body.properties;
      assert.equal(p.advanced_features.enable_tools, true);
      assert.equal(p.advanced_features.enable_rtm, true);
      assert.equal(p.remote_rtc_uids[0], '4321');
      const tools = p.llm.tools;
      assert.deepEqual(tools.map((t: { function: { name: string } }) => t.function.name), [
        'search_travel', 'select_travel_option', 'prepare_travel_booking', 'confirm_travel_booking',
        'get_travel_status', 'prepare_travel_cancellation', 'confirm_travel_cancellation',
      ]);
      const instructions = JSON.stringify(p.llm.system_messages);
      assert.match(instructions, /Authenticated travel tools are enabled/);
      assert.match(instructions, /Do not read tables/);
      assert.match(instructions, /plain text/i);
      assert.match(instructions, /no markdown/i);
      assert.match(instructions, /one or two short sentences/);
      assert.doesNotMatch(JSON.stringify(p.llm.system_messages), /Travel tools are unavailable/);
      for (const t of tools) {
        assert.equal(t.server.url, 'https://tools.example.test/api/travel-tools');
        assert.equal(verifyTravelToken(t.server.headers.Authorization.slice(7))?.role, 'tool');
      }
      assert.equal(tools[0].server.body.criteria, '{{args.criteria}}');
      const criteria = tools[0].function.parameters.properties.criteria;
      assert.equal(criteria.type, 'object');
      for (const key of ['startDate', 'endDate']) assert.match(criteria.properties[key].description, /YYYY-MM-DD/);
      for (const key of ['pickupTime', 'dropoffTime']) assert.match(criteria.properties[key].description, /HH:mm/);
      assert.match(criteria.properties.children.description, /unsupported/i);
      assert.match(criteria.properties.pickupLocation.description, /-24\.38, -128\.32/);
      const select = tools.find((t: { function: { name: string } }) => t.function.name === 'select_travel_option');
      assert.ok(select);
      assert.deepEqual(select.function.parameters.required, ['offerId', 'revision', 'searchGeneration']);
      joins++;
      return Response.json({ agent_id: 'configured-test-agent', state: 'RUNNING' });
    };
    const { POST: invite } = await import('../app/api/invite-agent/route');
    const response = await invite(new NextRequest('http://localhost/api/invite-agent', { method: 'POST', body: JSON.stringify({ requester_id: '4321', channel_name: 'configured-test' }) }));
    assert.equal(response.status, 200);
    const started = await response.json();
    assert.equal(joins, 1);
    assert.equal(started.travelEnabled, true);
    const browserAuth = verifyTravelToken(started.travelSession)!;
    assert.equal(browserAuth.role, 'browser');
    assert.doesNotMatch(JSON.stringify(started), /\.tool\./, 'Tool capability must not reach browser');

    // Exercise real HTTP handler error normalization with provider failure injected at our adapter boundary.
    const { handle } = await import('../lib/travel/http');
    const search = (category = 'stay', role: 'browser' | 'tool' = 'browser', criteria: Record<string, unknown> = category === 'flight'
      ? { startDate, endDate, origin: 'JFK', destination: 'LAX' }
      : { startDate, endDate }) => {
      const token = role === 'tool' ? createTravelToken(browserAuth.id, 'tool') : started.travelSession;
      const path = role === 'tool' ? '/api/travel-tools' : '/api/travel';
      return handle(new NextRequest('http://localhost' + path, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify({ action: 'search', category, criteria }),
      }), role);
    };
    let requests = 0;
    DuffelProvider.prototype.search = async () => { requests++; throw new ProviderError('provider_access_required', 'Provider denied access.'); };
    for (const role of ['tool', 'browser'] as const) {
      const disabled = await search('stay', role);
      assert.equal(disabled.status, 403);
      assert.equal((await disabled.json()).code, 'category_disabled');
    }
    assert.equal(requests, 0, 'Disabled stays must never reach Duffel');
    const denied = await search('car');
    assert.equal(denied.status, 403);
    const failure = await denied.json();
    assert.equal(failure.code, 'provider_access_required');
    assert.match(failure.message, /Car search is not available with this Duffel test account/);
    assert.match(failure.message, /Cars access/);
    assert.match(failure.message, /No booking was submitted/);
    assert.doesNotMatch(failure.message, /processing/);
    assert.equal(failure.state.view, 'search');
    assert.equal(failure.state.operations.length, 0);
    assert.ok(failure.state.unavailableCategories.car);
    assert.equal((await search('car')).status, 403);
    assert.equal(requests, 1, 'Denied category is gated for this session');
    DuffelProvider.prototype.search = async () => [{ id: 'off_shared', category: 'flight', title: 'Shared flight', subtitle: 'JFK to LAX', total: { amount: '100', currency: 'USD' }, details: [], providerData: { private: 'redact-me' } }];
    const flight = await search('flight');
    assert.equal(flight.status, 200, 'Car access denial must not disable flights');
    const flightResult = await flight.json();
    assert.equal(flightResult.state.searchError, undefined);
    assert.match(flightResult.agentMessage, new RegExp('Trip revision ' + flightResult.state.revision));
    const status = await handle(new NextRequest('http://localhost/api/travel-tools', { method: 'POST', headers: { Authorization: 'Bearer ' + createTravelToken(browserAuth.id, 'tool') }, body: JSON.stringify({ action: 'status' }) }), 'tool');
    const voiceState = (await status.json()).state;
    assert.deepEqual(voiceState, flightResult.state, 'Status tool must see exactly the browser search result');
    assert.doesNotMatch(JSON.stringify(voiceState), /redact-me/);
    // Reset the simulated denial for the independent car payload tests.
    await store.update(browserAuth.id, state => { state.unavailableCategories = {}; });
    // Replay the two observed voice payloads and check what reaches Duffel.
    const carRequests: unknown[] = [];
    DuffelProvider.prototype.search = async input => { carRequests.push(input); return []; };
    const car = { startDate, endDate, pickupTime: '10:00', dropoffTime: '10:00' };
    const timestamps = { pickupTime: startDate + 'T10:00:00', dropoffTime: endDate + 'T10:00:00' };
    assert.equal((await search('car', 'tool', timestamps)).status, 200);
    assert.equal((await search('car', 'tool', {
      startDate, endDate, pickupTime: timestamps.pickupTime + '-05:00', dropoffTime: timestamps.dropoffTime + '-05:00',
    })).status, 200);
    assert.equal((await search('car', 'browser', car)).status, 200);
    const expected = { ...car, category: 'car', adults: 1 };
    assert.deepEqual(carRequests, [expected, expected, expected]);
    assert.equal((await search('car', 'tool', { ...timestamps, startDate: endDate })).status, 400);
    assert.equal((await search('car', 'tool', { ...timestamps, pickupTime: startDate + 'T25:00:00' })).status, 400);
    assert.equal(carRequests.length, 3);

    DuffelProvider.prototype.search = async () => { throw new ProviderError('provider_unavailable', 'Search timed out.'); };
    const timedOut = await search('car', 'tool');
    assert.equal(timedOut.status, 502);
    const timeoutBody = await timedOut.json();
    assert.match(timeoutBody.message, /No booking was submitted/);
    assert.equal(timeoutBody.state.view, 'search');
    assert.equal(timeoutBody.state.searchError.code, 'provider_unavailable');
    assert.equal(timeoutBody.state.unavailableCategories.car, undefined, 'Transient error must not disable a category');
    assert.match(travelFailure(new ProviderError('provider_outcome_unknown', 'Lost response', true), 'book').message, /uncertain/);
    assert.doesNotMatch(travelFailure(new Error('secret-provider-payload'), 'search').message, /secret|processing/);

    // Recover an operation committed just before the Next process exited.
    const { GET: recover } = await import('../app/api/travel/recover/route');
    const cron = (secret: string) => recover(new Request('http://localhost/api/travel/recover', {
      headers: { Authorization: 'Bearer ' + secret },
    }));
    delete process.env.CRON_SECRET;
    assert.equal((await cron('undefined')).status, 401);
    process.env.CRON_SECRET = 'test-cron-secret';
    assert.equal((await cron('wrong-cron-token')).status, 401);
    const interrupted = initialState('recovery-test');
    const quote = { id: 'off_recovery', quoteId: 'off_recovery', category: 'flight' as const,
      title: 'Test flight', subtitle: 'JFK to LAX', total: { amount: '100', currency: 'USD' }, details: [], providerData: {} };
    interrupted.operations.push({ id: 'pending-test', category: 'flight', kind: 'book', status: 'queued', quote });
    await store.create(interrupted);
    travelStore.active = async () => [interrupted.id];
    let bookings = 0;
    DuffelProvider.prototype.book = async () => {
      bookings++;
      return { ...quote, reference: 'TEST', status: 'confirmed' };
    };
    assert.deepEqual(await (await cron('test-cron-secret')).json(), { processed: 1, failed: 0 });
    assert.deepEqual(await (await cron('test-cron-secret')).json(), { processed: 0, failed: 0 });
    assert.equal(bookings, 1);
    assert.equal((await store.read(interrupted.id)).operations[0].status, 'completed');

    // A newer successful search must not be erased by an older failed request.
    let rejectOld!: (reason: Error) => void;
    DuffelProvider.prototype.search = input => input.category === 'flight' ? new Promise((_resolve, reject) => { rejectOld = reject; }) : Promise.resolve([]);
    const concurrentState = initialState('parallel'); await store.create(concurrentState);
    const service = new TravelService(store, new DuffelProvider());
    const oldSearch = service.execute(concurrentState.id, { action: 'search', category: 'flight', criteria: { startDate, origin: 'JFK', destination: 'LAX' } });
    while (!rejectOld) await new Promise(resolve => setTimeout(resolve, 0));
    await service.execute(concurrentState.id, { action: 'search', category: 'car', criteria: { startDate, endDate } });
    rejectOld(new ProviderError('provider_unavailable', 'Old request failed'));
    await assert.rejects(oldSearch);
    assert.equal((await store.read(concurrentState.id)).category, 'car');
    assert.equal((await store.read(concurrentState.id)).view, 'results');
    assert.equal((await store.read(concurrentState.id)).searchError, undefined);

    let loads = 0; let release!: () => void;
    const refreshQueue = createRefreshQueue();
    const refresh = () => refreshQueue(async () => { loads++; if (loads === 1) await new Promise<void>(resolve => { release = resolve; }); });
    const first = refresh(); refresh(); refresh(); release(); await first;
    assert.equal(loads, 2, 'Pushes received during a snapshot must trigger one follow-up read');
    await refresh(); assert.equal(loads, 3, 'Queue accepts a later reconnect/manual refresh');

    const originalLog = console.info; const traces: unknown[] = [];
    console.info = (...args) => { traces.push(args); };
    try {
      travelTrace('disabled', { enabled: true }); assert.equal(traces.length, 0);
      process.env.TRAVEL_DIAGNOSTICS = 'true'; travelTrace('command_result', { action: 'status', revision: 3, ok: true });
      assert.equal(traces.length, 1);
      assert.doesNotMatch(JSON.stringify(traces), /duffel_test_fixture|test-only-secret|fedcba/);
    } finally { console.info = originalLog; }
    console.log('Configured wire serialization, HTTP failures/access gating, stale search, refresh queue and safe diagnostics passed.');
  } finally {
    globalThis.fetch = originalFetch; DuffelProvider.prototype.search = originalSearch;
    DuffelProvider.prototype.book = originalBook;
    Object.assign(travelStore, originalStore); process.env = previousEnv;
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
