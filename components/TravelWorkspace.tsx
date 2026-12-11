'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { RTMClient } from 'agora-rtm';
import { Plane, BedDouble, CarFront, ArrowLeft, ArrowRight, RefreshCw, Check, Clock3 } from 'lucide-react';
import { Button } from './ui/button';
import { DEFAULT_AGENT_UID } from '@/lib/agora';
import type { TravelCategory, Money } from '@/lib/travel/types';
import '../styles/travel.css';

import { createRefreshQueue } from '@/lib/travel/refresh-queue';
import type { TravelSnapshot } from '@/lib/travel/state';
type Operation = TravelSnapshot['operations'][number];
type ResponseBody = { ok: boolean; code?: string; message?: string; state?: TravelSnapshot; agentMessage?: string };
const categories = [
  { id: 'flight' as const, name: 'Flights', Icon: Plane },
  { id: 'stay' as const, name: 'Stay', Icon: BedDouble },
  { id: 'car' as const, name: 'Car', Icon: CarFront },
];
const pending = (operation: Operation) => ['queued', 'running', 'reconciling'].includes(operation.status);
function money(value: Money) {
  const amount = Number(value.amount);
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: value.currency }).format(amount); }
  catch { return `${value.amount} ${value.currency}`; }
}
function futureDate(days: number) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function TravelWorkspace({ session, active, liveUpdates, rtmClient, channel, onReset }: {
  session?: string; active: boolean; liveUpdates?: boolean; rtmClient?: RTMClient | null; channel?: string;
  onReset: () => Promise<boolean>;
}) {
  const [snapshot, setSnapshot] = useState<TravelSnapshot>();
  const [category, setCategory] = useState<TravelCategory>('flight');
  const [startDate, setStartDate] = useState(() => futureDate(14));
  const [endDate, setEndDate] = useState(() => futureDate(18));
  const [roundTrip, setRoundTrip] = useState(true);
  const [adults, setAdults] = useState<1 | 2>(1);
  const [origin, setOrigin] = useState('JFK');
  const [destination, setDestination] = useState('LAX');
  const [pickupTime, setPickupTime] = useState('10:00');
  const [dropoffTime, setDropoffTime] = useState('10:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [retryMessage, setRetryMessage] = useState('');
  const [acceptedPolicies, setAcceptedPolicies] = useState(false);
  const [view, setView] = useState<'search' | 'results' | 'detail' | 'review' | 'itinerary'>('search');
  const [now, setNow] = useState(() => Date.now());
  const [today] = useState(() => futureDate(0));
  const currentSession = useRef(session);
  const stateRef = useRef<TravelSnapshot | undefined>(undefined);
  const inFlight = useRef(false);
  const notifiedOperations = useRef(new Set<string>());
  const enabled = !!session && active && !snapshot?.closed;
  const openOperations = snapshot?.operations.filter(pending) ?? [];

  const applySnapshot = useCallback((next: TravelSnapshot) => {
    if (stateRef.current?.id === next.id && stateRef.current.revision >= next.revision) return;
    const previous = stateRef.current;
    stateRef.current = next;
    setSnapshot(next);
    if (next.searchError) setView('search');
    if (previous?.category !== next.category) setCategory(next.category);
    if (next.review?.id !== previous?.review?.id) {
      setAcceptedPolicies(false);
      if (next.review) setView('review');
    } else if (next.selected?.id !== previous?.selected?.id && next.selected) setView('detail');
    else if (next.options !== previous?.options && next.view === 'results' && !next.selected) setView('results');
    if (next.operations.some(op => !previous?.operations.some(old => old.id === op.id)) ||
      next.bookings.length !== (previous?.bookings.length ?? 0)) setView('itinerary');
  }, []);

  const sendContext = useCallback(async (text: string, expectedSession: string) => {
    const { AgoraVoiceAI, ChatMessageType, ChatMessagePriority } = await import('agora-agent-client-toolkit');
    if (currentSession.current !== expectedSession || !active) throw new Error('Session ended.');
    const revision = stateRef.current?.revision;
    console.debug('[travel] context_send', { revision });
    await AgoraVoiceAI.getInstance().sendText(String(DEFAULT_AGENT_UID), {
      messageType: ChatMessageType.TEXT, priority: ChatMessagePriority.APPEND,
      responseInterruptable: true, text,
    });
    console.debug('[travel] context_transport_accepted', { revision });
  }, [active]);

  const loadSnapshot = useCallback(async () => {
    if (!session) return;
    const expectedSession = session;
    try {
      const response = await fetch('/api/travel', { headers: { Authorization: `Bearer ${session}` }, cache: 'no-store' });
      const result = await response.json() as ResponseBody;
      if (currentSession.current !== expectedSession) return;
      if (!response.ok || !result.ok || !result.state) throw new Error('Could not refresh your trip. Displayed details may be out of date.');
      applySnapshot(result.state);
      setSyncError('');
    } catch (cause) {
      if (currentSession.current === expectedSession) setSyncError(cause instanceof Error ? cause.message : 'Could not refresh your trip.');
    }
  }, [session, applySnapshot]);
  const refreshQueue = useMemo(() => createRefreshQueue(), []);
  const refresh = useCallback(() => refreshQueue(loadSnapshot), [refreshQueue, loadSnapshot]);

  useEffect(() => {
    currentSession.current = session;
    stateRef.current = undefined;
    notifiedOperations.current.clear();
    setSnapshot(undefined);
    setError(''); setSyncError(''); setRetryMessage(''); setView('search'); setBusy(false);
    if (session) void refresh();
    return () => { currentSession.current = undefined; };
  }, [session, refresh]);

  useEffect(() => {
    if (!session) return;
    const visible = () => { if (document.visibilityState === 'visible') void refresh(); };
    const onMessage = (event: { message: string | Uint8Array; channelName?: string }) => {
      if (event.channelName && event.channelName !== channel) return;
      try {
        const data = JSON.parse(typeof event.message === 'string' ? event.message : new TextDecoder().decode(event.message));
        if (data.object !== 'travel.state_changed' || (stateRef.current && data.sessionId !== stateRef.current.id) || typeof data.revision !== 'number') return;
        if (data.revision > (stateRef.current?.revision ?? -1)) void refresh();
      } catch { /* Non-travel RTM events are owned by the voice toolkit. */ }
    };
    const onLinkState = (event: { currentState: string }) => { if (event.currentState === 'CONNECTED') void refresh(); };
    rtmClient?.addEventListener('message', onMessage);
    rtmClient?.addEventListener('linkState', onLinkState);
    window.addEventListener('focus', visible);
    document.addEventListener('visibilitychange', visible);
    // Recover only on reconnect, focus, visibility or explicit Refresh; no polling.
    window.addEventListener('online', visible);
    return () => {
      rtmClient?.removeEventListener('message', onMessage);
      rtmClient?.removeEventListener('linkState', onLinkState);
      window.removeEventListener('focus', visible);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', visible);
    };
  }, [session, channel, rtmClient, refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // A completion notification asks the model to read authoritative state; it does not narrate a scripted receipt.
  useEffect(() => {
    if (!active || !session || !snapshot) return;
    for (const op of snapshot.operations) {
      if (!['completed', 'failed'].includes(op.status) || notifiedOperations.current.has(op.id)) continue;
      notifiedOperations.current.add(op.id);
      const message = `Travel operation ${op.id} has updated. Read the current trip status tool before explaining its result. Do not assume a booking succeeded from this message.`;
      void sendContext(message, session).catch(() => {
        if (currentSession.current === session) { setRetryMessage(message); setError('Your trip updated, but the agent did not receive the update. Retry the update or ask for your trip status.'); }
      });
    }
  }, [snapshot, active, session, sendContext]);

  const command = async (payload: Record<string, unknown>) => {
    if (!session || inFlight.current || (!active && payload.action !== 'reset')) return;
    const expectedSession = session;
    inFlight.current = true; setBusy(true); setError(''); setRetryMessage('');
    try {
      const response = await fetch('/api/travel', {
        method: 'POST', headers: { Authorization: `Bearer ${session}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as ResponseBody;
      if (currentSession.current !== expectedSession) return;
      if (result.state) applySnapshot(result.state);
      if (!response.ok || !result.ok) throw new Error(result.message || 'The action could not be completed. Refresh your trip before trying again.');
      if (payload.action === 'reset') {
        if (await onReset()) { setSnapshot(undefined); stateRef.current = undefined; setView('search'); }
        else setError('Trip reset, but the voice session could not stop. Use End again before starting another session.');
      } else if (result.agentMessage && active) {
        try { await sendContext(result.agentMessage, expectedSession); }
        catch { setRetryMessage(result.agentMessage); setError('Your selection was saved, but the agent did not receive it. Retry the update or say your selection aloud.'); }
      }
    } catch (cause) {
      if (currentSession.current === expectedSession) { setError(cause instanceof Error ? cause.message : 'Could not complete the request. Refresh to check its status.'); void refresh(); }
    } finally {
      inFlight.current = false;
      if (currentSession.current === expectedSession) setBusy(false);
    }
  };

  const search = (event: FormEvent) => {
    event.preventDefault();
    void command({ action: 'search', category, criteria: {
      startDate, ...(category !== 'flight' || roundTrip ? { endDate } : {}), adults,
      ...(category === 'flight' ? { origin: origin.toUpperCase(), destination: destination.toUpperCase() } : {}),
      ...(category === 'car' ? { pickupTime, dropoffTime } : {}),
    } });
  };
  const review = snapshot?.review;
  const expired = !!review && Date.parse(review.expiresAt) <= now;
  const policies = (review?.quote.privacyPolicies ?? []);
  const results = (snapshot?.options ?? []).filter(option => option.category === category);
  const canSubmit = enabled && !busy && openOperations.length === 0;
  const unavailable = snapshot?.unavailableCategories?.[category];

  return <section className="travel-workspace" aria-label="Your test trip">
    <div className="travel-topline"><span className="travel-test-label">Duffel test bookings · no real tickets or charges</span>
      {session && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void refresh()} aria-label="Refresh trip"><RefreshCw size={14} /> Refresh</Button>}
    </div>
    <nav className="travel-tabs" aria-label="Travel categories">
      {categories.map(({ id, name, Icon }) => <button key={id} type="button" aria-pressed={category === id && view !== 'itinerary'} onClick={() => { setCategory(id); setView('search'); }}><Icon size={17} />{name}</button>)}
      <button type="button" aria-pressed={view === 'itinerary'} onClick={() => setView('itinerary')}>Your trip <span>{snapshot?.bookings.length ?? 0}</span></button>
    </nav>
    {!session && <p className="travel-hint">Start the voice assistant to search and book. You can speak or use these controls.</p>}
    {snapshot?.searchError && snapshot.category === category && !error && !unavailable && view === 'search' && <p className="travel-error" role="alert">{snapshot.searchError.message}</p>}
    {unavailable && error !== unavailable && <p className="travel-hint">{unavailable}</p>}
    {session && active && !liveUpdates && <p className="travel-hint">Automatic trip updates are unavailable. Use Refresh to check a pending booking.</p>}
    {syncError && <p className="travel-error" role="alert">{syncError}</p>}
    {error && <div className="travel-error" role="alert">{error}{retryMessage && <Button size="sm" variant="outline" disabled={busy || !active} onClick={() => {
      if (!session) return;
      void sendContext(retryMessage, session).then(() => { setRetryMessage(''); setError(''); }).catch(() => setError('The agent still did not receive the update. You can ask for your trip status aloud.'));
    }}>Retry agent update</Button>}</div>}
    {view === 'search' && <form onSubmit={search} className="travel-search"><fieldset disabled={!enabled || busy} className="travel-search-fields">
      <div className="travel-section-heading"><h2>{category === 'flight' ? 'Where would you like to fly?' : category === 'stay' ? 'Find your test stay' : 'Find your test rental'}</h2><p>{category === 'flight' ? 'Compare flights for seeded fictional adult travelers.' : 'This guided sandbox uses Duffel’s special test location, not inventory at your flight destination.'}</p></div>
      {category === 'flight' && <div className="travel-fields"><label>From airport<input value={origin} onChange={e => setOrigin(e.target.value)} required pattern="[A-Za-z]{3}" maxLength={3} placeholder="JFK" /></label><label>To airport<input value={destination} onChange={e => setDestination(e.target.value)} required pattern="[A-Za-z]{3}" maxLength={3} placeholder="LAX" /></label></div>}
      {category === 'flight' && <label className="travel-check"><input type="checkbox" checked={roundTrip} onChange={e => setRoundTrip(e.target.checked)} /> Round trip</label>}
      <div className="travel-fields"><label>{category === 'flight' ? 'Departure' : category === 'stay' ? 'Check-in' : 'Pickup date'}<input type="date" value={startDate} min={today} onChange={e => setStartDate(e.target.value)} required /></label>
        {(category !== 'flight' || roundTrip) && <label>{category === 'flight' ? 'Return' : category === 'stay' ? 'Check-out' : 'Drop-off date'}<input type="date" value={endDate} min={startDate} onChange={e => setEndDate(e.target.value)} required /></label>}
      </div>
      {category === 'car' ? <div className="travel-fields"><label>Pickup time<input type="time" value={pickupTime} onChange={e => setPickupTime(e.target.value)} required /></label><label>Drop-off time<input type="time" value={dropoffTime} onChange={e => setDropoffTime(e.target.value)} required /></label></div> : <label className="travel-adults">Adults<select value={adults} onChange={e => setAdults(Number(e.target.value) as 1 | 2)}><option value="1">1 fictional adult</option><option value="2">2 fictional adults</option></select></label>}
      {category === 'car' && <p className="travel-hint">Seeded adult driver · pay-at-counter test rates · no card details</p>}
      <Button type="submit" disabled={!canSubmit || !!unavailable}>{busy ? 'Searching…' : `Search ${category === 'flight' ? 'flights' : category === 'stay' ? 'stays' : 'cars'}`}<ArrowRight size={16} /></Button>
    </fieldset></form>}
    {view === 'results' && <div className="travel-results"><div className="travel-section-heading"><Button variant="ghost" size="sm" onClick={() => setView('search')}><ArrowLeft size={14} /> Change search</Button><h2>{results.length ? 'Compare your options' : 'No options found'}</h2><p>{results.length ? 'Select an option to see details. Selection does not book.' : 'Try different dates or ask the assistant for another search.'}</p></div>
      {results.map(option => <article key={option.id} className="travel-result"><div><h3>{option.title}</h3><p>{option.subtitle}</p><p className="travel-price">{money(option.total)} <span>total</span></p></div><Button variant="outline" disabled={!canSubmit} onClick={() => void command({ action: 'select', offerId: option.id })}>Details <ArrowRight size={14} /></Button></article>)}
    </div>}
    {view === 'detail' && snapshot?.selected && <div className="travel-details"><Button variant="ghost" size="sm" onClick={() => setView('results')}><ArrowLeft size={14} /> Options</Button><h2>{snapshot.selected.title}</h2><p>{snapshot.selected.subtitle}</p><ul>{snapshot.selected.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul><p className="travel-price">{money(snapshot.selected.total)} <span>total</span></p><p className="travel-hint">We’ll refresh the price and terms before you confirm.</p><Button disabled={!canSubmit} onClick={() => void command({ action: 'prepare' })}>Review test booking <ArrowRight size={16} /></Button></div>}
    {view === 'review' && review && <div className="travel-review"><p className="travel-eyebrow">{review.kind === 'cancel' ? 'Cancellation review' : 'Your test booking'}</p><h2>{review.quote.title}</h2><p>{review.quote.subtitle}</p><ul>{review.quote.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul>{review.kind === 'cancel' ? (review.refund ? <p className="travel-price">{money(review.refund)} <span>test refund</span></p> : <p className="travel-hint">Refund amount is not provided by this cancellation quote.</p>) : <p className="travel-price">{money(review.quote.total)} <span>total</span></p>}<p className="travel-hint">{expired ? 'This review expired. Request a fresh review before confirming.' : 'Confirm only after checking the dates, details and terms. No real travel or payment is created.'}</p>
      {policies.length > 0 && <label className="travel-check"><input type="checkbox" checked={acceptedPolicies} onChange={e => setAcceptedPolicies(e.target.checked)} /><span>I accept the provider policies for this test booking: {policies.map((policy, index) => <span className="travel-policy" key={index}>{policy}</span>)}</span></label>}
      <div className="travel-actions"><Button variant="outline" disabled={busy} onClick={() => setView(review.kind === 'cancel' ? 'itinerary' : 'detail')}>Back</Button>{expired ? <Button disabled={!canSubmit} onClick={() => void command(review.kind === 'cancel' ? { action: 'cancel_prepare', bookingId: review.bookingId } : { action: 'prepare' })}>Refresh review</Button> : <Button disabled={!canSubmit || (policies.length > 0 && !acceptedPolicies)} onClick={() => void command({ action: review.kind === 'cancel' ? 'cancel' : 'book', confirmationId: review.confirmationId, acceptedPolicies })}>{review.kind === 'cancel' ? 'Confirm test cancellation' : 'Confirm test booking'}</Button>}</div>
    </div>}
    {view === 'itinerary' && <div className="travel-itinerary"><div className="travel-section-heading"><h2>Your test trip</h2><p>Each reservation has its own outcome. Resetting this screen does not cancel bookings.</p></div>
      {snapshot?.operations.filter(op => op.status !== 'completed').map(op => <div key={op.id} className="travel-operation" data-status={op.status} role="status"><Clock3 size={17} /><div><strong>{op.status === 'reconciling' ? 'Checking booking result' : op.status === 'failed' ? 'Request failed' : 'Booking in progress'}</strong><p>{op.message || (op.status === 'reconciling' ? 'The provider outcome is uncertain. Do not submit another booking.' : 'The server is processing your request. You can keep talking.')}</p></div></div>)}
      {!snapshot?.bookings.length && !snapshot?.operations.length && <p className="travel-empty">Your flight, stay and car receipts will appear here.</p>}
      {snapshot?.bookings.map(booking => <article key={booking.id} className="travel-booking"><div className="travel-receipt-top"><span className="travel-eyebrow">{booking.category}</span><span className="travel-booking-status"><Check size={14} />{booking.status}</span></div><h3>{booking.title}</h3><p className="travel-price">{money(booking.total)}</p><dl><dt>Test reference</dt><dd>{booking.reference}</dd></dl><details><summary>Booking details</summary><ul>{booking.details.map((detail, index) => <li key={index}>{detail}</li>)}</ul></details>{booking.status === 'confirmed' && <Button variant="outline" size="sm" disabled={!canSubmit} onClick={() => void command({ action: 'cancel_prepare', bookingId: booking.id })}>Review cancellation</Button>}</article>)}
      {session && <div className="travel-reset"><Button variant="outline" disabled={busy || openOperations.length > 0} onClick={() => void command({ action: 'reset' })}>End and reset demo</Button>{openOperations.length > 0 && <p>Reset becomes available once pending bookings are resolved.</p>}</div>}
    </div>}
  </section>;
}
