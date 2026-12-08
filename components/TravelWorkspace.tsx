'use client';

import { ensureWorkspaceSession } from '@/lib/workspace-client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  Compass,
  ExternalLink,
  Plane,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from './ui/alert';
import { Button } from './ui/button';
import type {
  OfferQuote,
  SupplierOffer,
  TravelGuidanceResult,
  WorkspaceSnapshot,
} from '@/types/travel';

interface TravelWorkspaceProps {
  channel?: string;
  active: boolean;
}


function formatUsd(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function TravelWorkspace({
  channel,
  active,
}: TravelWorkspaceProps) {

  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // Editable Trip Brief form state
  const [origin, setOrigin] = useState('Boston, MA (BOS)');
  const [destination, setDestination] = useState(
    'Bar Harbor and Acadia National Park, Maine, United States',
  );
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [guests, setGuests] = useState(2);
  const [maxBudgetUsd, setMaxBudgetUsd] = useState('');
  const [briefDirty, setBriefDirty] = useState(false);
  const briefDirtyRef = useRef(briefDirty);
  const workspaceReadVersion = useRef(0);
  useEffect(() => {
    briefDirtyRef.current = briefDirty;
  }, [briefDirty]);

  // Offer selection, repricing approval, and traveler label
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [approvedQuoteKey, setApprovedQuoteKey] = useState<string | null>(null);
  const [travelerName, setTravelerName] = useState('Alex Morgan');

  // Read-only travel guidance state
  const [guidanceQuery, setGuidanceQuery] = useState(
    'BHB vs BGR airport and Acadia park access',
  );
  const [guidance, setGuidance] = useState<TravelGuidanceResult | null>(null);

  const syncFromSnapshot = useCallback(
    (next: WorkspaceSnapshot, preserveForm: boolean) => {
      setSnapshot(next);
      if (!preserveForm) {
        setOrigin(next.brief.origin);
        setDestination(next.brief.destination);
        setCheckIn(next.brief.checkIn);
        setCheckOut(next.brief.checkOut);
        setGuests(next.brief.guests);
        setMaxBudgetUsd(
          next.brief.maxBudgetUsd != null ? String(next.brief.maxBudgetUsd) : '',
        );
      }
      setSelectedOfferId((prev) => {
        if (prev && next.offers.some((o) => o.offerId === prev)) return prev;
        return next.offers[0]?.offerId ?? null;
      });
    },
    [],
  );

  const loadWorkspace = useCallback(
    async () => {
      const requestVersion = ++workspaceReadVersion.current;
      try {
        await ensureWorkspaceSession();
        const res = await fetch(
          '/api/workspace',
          { cache: 'no-store' },
        );
        if (!res.ok) throw new Error('Failed to load sandbox workspace');
        const data = (await res.json()) as WorkspaceSnapshot;
        if (requestVersion !== workspaceReadVersion.current) return;
        syncFromSnapshot(data, briefDirtyRef.current);
        setStatusError(null);
      } catch (err) {
        if (requestVersion !== workspaceReadVersion.current) return;
        setStatusError(
          err instanceof Error ? err.message : 'Could not load workspace',
        );
      } finally {
        if (requestVersion === workspaceReadVersion.current) setLoading(false);
      }
    },
    [syncFromSnapshot],
  );

  // Initial workspace load
  useEffect(() => {
    setBriefDirty(false);
    setApprovedQuoteKey(null);
    void loadWorkspace();
  }, [loadWorkspace]);

  // Poll workspace while live voice call is active so voice tool calls update UI automatically
  useEffect(() => {
    if (!active || busyAction) return;
    const timer = window.setInterval(() => {
      void loadWorkspace();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [active, busyAction, loadWorkspace]);

  const runWorkspacePost = async (
    actionName: string,
    payload: Record<string, unknown>,
  ) => {
    workspaceReadVersion.current++;
    setBusyAction(actionName);
    setStatusError(null);
    try {
      const res = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: actionName,
          ...payload,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        result?: Record<string, unknown>;
        snapshot?: WorkspaceSnapshot;
      };
      if (data.snapshot) {
        syncFromSnapshot(data.snapshot, actionName !== 'reset_sandbox');
      }
      if (!res.ok && data.error) {
        setStatusError(data.error);
      }
      return data;
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Workspace request failed',
      );
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const handleSearchOffers = async (e: React.FormEvent) => {
    e.preventDefault();
    setApprovedQuoteKey(null);
    setBriefDirty(false);
    const data = await runWorkspacePost('search_offers', {
      origin,
      destination,
      checkIn,
      checkOut,
      guests,
      maxBudgetUsd: maxBudgetUsd.trim() ? Number(maxBudgetUsd) : null,
    });
    const result = data?.result as
      | { ok?: boolean; status?: string; message?: string }
      | undefined;
    if (result && !result.ok && result.message) {
      setStatusError(result.message);
    }
  };

  const handleRefreshOffer = async (offer: SupplierOffer) => {
    const data = await runWorkspacePost('refresh_offer', {
      offerId: offer.offerId,
    });
    const result = data?.result as
      | {
          ok?: boolean;
          status?: string;
          message?: string;
          requiresFreshApproval?: boolean;
        }
      | undefined;
    if (!result) return;
    if (!result.ok && result.message) {
      setStatusError(result.message);
      return;
    }
    if (result.ok) {
      setSelectedOfferId(offer.offerId);
      if (result.requiresFreshApproval) {
        setApprovedQuoteKey(null);
      }
    }
  };

  const selectedOffer = useMemo(
    () =>
      snapshot?.offers.find((o) => o.offerId === selectedOfferId) ??
      snapshot?.offers[0] ??
      null,
    [snapshot, selectedOfferId],
  );

  const activeQuote: OfferQuote | null = useMemo(() => {
    if (!selectedOffer) return null;
    return snapshot?.quotesByOffer[selectedOffer.offerId] ?? null;
  }, [selectedOffer, snapshot]);

  const currentQuoteKey = activeQuote
    ? `${activeQuote.quoteId}:r${activeQuote.revision}`
    : null;
  const needsFreshApproval = Boolean(activeQuote?.requiresFreshApproval);
  const isFreshlyApproved =
    !needsFreshApproval ||
    (currentQuoteKey !== null && approvedQuoteKey === currentQuoteKey);

  const handleBookStay = async () => {
    if (!activeQuote) return;
    const data = await runWorkspacePost('book_stay', {
      quoteId: activeQuote.quoteId,
      approvedRevision: activeQuote.revision,
      travelerName: travelerName.trim() || 'Demo Traveler',
      confirmationId: `UI-${activeQuote.quoteId}-R${activeQuote.revision}`,
    });
    const result = data?.result as
      | { ok?: boolean; status?: string; message?: string }
      | undefined;
    if (result && !result.ok && result.message) {
      setStatusError(result.message);
    }
  };

  const handleSimulatePriceIncrease = async () => {
    const targetKey = selectedOffer?.offerId ?? '*';
    const currentDelta =
      snapshot?.simulation.priceDeltaUsdByOffer[targetKey] ??
      snapshot?.simulation.priceDeltaUsdByOffer['*'] ??
      0;
    const nextMap = {
      ...(snapshot?.simulation.priceDeltaUsdByOffer ?? {}),
      [targetKey]: currentDelta + 25,
    };
    await runWorkspacePost('set_simulation', {
      priceDeltaUsdByOffer: nextMap,
    });
  };

  const handleToggleOutage = async () => {
    await runWorkspacePost('set_simulation', {
      unavailable: !(snapshot?.simulation.unavailable ?? false),
    });
  };

  const handleResetSandbox = async () => {
    setApprovedQuoteKey(null);
    setBriefDirty(false);
    await runWorkspacePost('reset_sandbox', {});
  };

  const handleSearchGuidance = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await runWorkspacePost('search_guidance', {
      query: guidanceQuery,
    });
    const result = data?.result as TravelGuidanceResult | undefined;
    if (result?.ok) {
      setGuidance(result);
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="travel-workspace">
        <p className="demo-note">Loading sandbox travel workspace…</p>
      </div>
    );
  }

  const airportOptions = snapshot?.airportOptions ?? [];
  const offers = snapshot?.offers ?? [];
  const reservations = snapshot?.reservations ?? [];
  const supplierUnavailable = snapshot?.simulation.unavailable ?? false;
  const activeDeltaEntries = Object.entries(
    snapshot?.simulation.priceDeltaUsdByOffer ?? {},
  );

  return (
    <div className="travel-workspace" aria-label="Travel booking workspace">
      <div className="travel-header-bar">
        <div>
          <div className="travel-eyebrow-row">
            <span className="travel-badge travel-badge-sandbox">
              {snapshot?.sandboxLabel ?? 'Sandbox — simulated record'}
            </span>
            {active ? (
              <span className="travel-badge travel-badge-live">
                Synced with voice call{channel ? ` · ${channel}` : ''}
              </span>
            ) : (
              <span className="travel-badge travel-badge-muted">
                Local sandbox preview
              </span>
            )}
          </div>
          <h2>Bar Harbor &amp; Acadia Trip Workspace</h2>
          <p className="demo-note">
            Compare sandbox hotel inventory, inspect airport trade-offs, verify
            repriced quotes, and confirm a simulated TRV stay receipt.
          </p>
        </div>

        <div
          className="travel-sim-controls"
          aria-label="Sandbox supplier simulation controls"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={handleSimulatePriceIncrease}
          >
            Simulate +$25 price change
          </Button>
          <Button
            type="button"
            variant={supplierUnavailable ? 'destructive' : 'outline'}
            size="sm"
            disabled={busyAction !== null}
            onClick={handleToggleOutage}
          >
            <WifiOff data-icon="inline-start" />
            {supplierUnavailable ? 'Restore supplier' : 'Supplier outage'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busyAction !== null}
            onClick={handleResetSandbox}
          >
            <RotateCcw data-icon="inline-start" />
            Reset my sandbox stays
          </Button>
        </div>
      </div>

      {activeDeltaEntries.length > 0 && (
        <Alert className="travel-alert">
          <AlertTriangle />
          <AlertTitle>Sandbox price simulation active</AlertTitle>
          <AlertDescription>
            Pending supplier rate override (
            {activeDeltaEntries
              .map(([k, v]) => `${k}: +$${v}`)
              .join(', ')}
            ). Click <strong>Refresh &amp; Reprice</strong> on an offer to check
            for price changes before confirming.
          </AlertDescription>
        </Alert>
      )}

      {statusError && (
        <Alert variant="destructive" className="travel-alert">
          <ShieldAlert />
          <AlertTitle>Attention</AlertTitle>
          <AlertDescription>{statusError}</AlertDescription>
        </Alert>
      )}

      {/* 1. Editable Trip Brief */}
      <section className="travel-card" aria-labelledby="trip-brief-heading">
        <div className="travel-card-head">
          <h3 id="trip-brief-heading">
            <Calendar className="travel-icon" aria-hidden="true" />
            Trip Brief
          </h3>
          {snapshot?.demoStayWindow && (
            <span className="demo-note">
              Sandbox window: {snapshot.demoStayWindow.checkInFrom} to{' '}
              {snapshot.demoStayWindow.checkOutThrough} (max{' '}
              {snapshot.demoStayWindow.maximumNights} nights)
            </span>
          )}
        </div>

        <form className="travel-brief-form" onSubmit={handleSearchOffers}>
          <label className="travel-field">
            <span>Origin</span>
            <input
              type="text"
              value={origin}
              onChange={(e) => {
                setOrigin(e.target.value);
                setBriefDirty(true);
              }}
              placeholder="Boston, MA (BOS)"
            />
          </label>
          <label className="travel-field">
            <span>Destination</span>
            <input
              type="text"
              value={destination}
              onChange={(e) => {
                setDestination(e.target.value);
                setBriefDirty(true);
              }}
              placeholder="Bar Harbor / Acadia, Maine"
            />
          </label>
          <label className="travel-field">
            <span>Check-in</span>
            <input
              type="date"
              value={checkIn}
              min={snapshot?.demoStayWindow.checkInFrom}
              max={snapshot?.demoStayWindow.checkOutThrough}
              onChange={(e) => {
                setCheckIn(e.target.value);
                setBriefDirty(true);
              }}
              required
            />
          </label>
          <label className="travel-field">
            <span>Check-out</span>
            <input
              type="date"
              value={checkOut}
              min={snapshot?.demoStayWindow.checkInFrom}
              max={snapshot?.demoStayWindow.checkOutThrough}
              onChange={(e) => {
                setCheckOut(e.target.value);
                setBriefDirty(true);
              }}
              required
            />
          </label>
          <label className="travel-field travel-field-sm">
            <span>Party size</span>
            <input
              type="number"
              min={1}
              max={4}
              value={guests}
              onChange={(e) => {
                setGuests(Math.max(1, Number(e.target.value) || 1));
                setBriefDirty(true);
              }}
              required
            />
          </label>
          <label className="travel-field travel-field-sm">
            <span>Max all-in USD</span>
            <input
              type="number"
              min={1}
              step="1"
              value={maxBudgetUsd}
              onChange={(e) => {
                setMaxBudgetUsd(e.target.value);
                setBriefDirty(true);
              }}
              placeholder="Optional"
            />
          </label>
          <div className="travel-brief-submit">
            <Button
              type="submit"
              disabled={busyAction !== null || !checkIn || !checkOut}
            >
              {busyAction === 'search_offers'
                ? 'Searching…'
                : 'Search sandbox offers'}
            </Button>
          </div>
        </form>
      </section>

      {/* 2. Airport & Transport Planning Strip + Read-only Travel Guidance */}
      <section className="travel-card" aria-labelledby="airports-heading">
        <div className="travel-card-head">
          <h3 id="airports-heading">
            <Plane className="travel-icon" aria-hidden="true" />
            Airport &amp; Transport Planning
          </h3>
          <span className="travel-badge travel-badge-warn">
            Transport: Unpriced
          </span>
        </div>

        <div className="travel-airport-grid">
          {airportOptions.map((airport) => (
            <article key={airport.code} className="travel-airport-card">
              <div className="travel-airport-top">
                <strong>
                  {airport.code} · {airport.name}
                </strong>
                <span className="travel-badge travel-badge-warn">
                  Transport: {airport.transportStatus}
                </span>
              </div>
              <p className="travel-meta">
                {airport.location} · TZ: {airport.timeZone}
              </p>
              <p className="travel-copy">{airport.comparison}</p>
              <div className="travel-airport-foot">
                <span className="demo-note">{airport.transportLabel}</span>
                <a
                  href={airport.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Airport info <ExternalLink aria-hidden="true" />
                </a>
              </div>
            </article>
          ))}
        </div>

        <form className="travel-guidance-bar" onSubmit={handleSearchGuidance}>
          <label className="travel-guidance-input">
            <span className="sr-only">Travel guidance query</span>
            <input
              type="text"
              value={guidanceQuery}
              onChange={(e) => setGuidanceQuery(e.target.value)}
              placeholder="Ask destination or airport guidance (no hotel pricing)"
            />
          </label>
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            disabled={busyAction !== null}
          >
            <Compass data-icon="inline-start" />
            Check travel guidance
          </Button>
        </form>

        {guidance && (
          <div className="travel-guidance-results">
            <div className="travel-guidance-meta">
              <span className="travel-badge travel-badge-muted">
                Guidance only — no room prices or availability
              </span>
              <span className="demo-note">
                Retrieved {formatTimestamp(guidance.retrievedAt)} ·{' '}
                {guidance.sandboxLabel}
              </span>
            </div>
            <ul>
              {guidance.items.map((item) => (
                <li key={item.url}>
                  <a href={item.url} target="_blank" rel="noopener noreferrer">
                    {item.title}
                  </a>
                  <p>{item.snippet}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 3. Lodging Offer Comparison & Repricing */}
      <section className="travel-card" aria-labelledby="offers-heading">
        <div className="travel-card-head">
          <h3 id="offers-heading">
            <Building2 className="travel-icon" aria-hidden="true" />
            Lodging Offer Comparison
          </h3>
          <span className="demo-note">
            10% lodging tax included · breakfast excluded · no payment collected
          </span>
        </div>

        {supplierUnavailable ? (
          <Alert variant="destructive">
            <WifiOff />
            <AlertTitle>Supplier unavailable</AlertTitle>
            <AlertDescription>
              Sandbox lodging supplier is currently offline. Zero room rates or
              availability offers are shown, and no synthetic offers were
              invented. Use <strong>Restore supplier</strong> above to resume
              sandbox searches.
            </AlertDescription>
          </Alert>
        ) : offers.length === 0 ? (
          <div className="travel-empty">
            <p className="demo-note">
              No active sandbox offers loaded yet. Adjust your Trip Brief above
              and click <strong>Search sandbox offers</strong> to query eligible
              rooms.
            </p>
          </div>
        ) : (
          <div className="travel-offers-grid">
            {offers.map((offer) => {
              const quote = snapshot?.quotesByOffer[offer.offerId];
              const isSelected = selectedOffer?.offerId === offer.offerId;
              return (
                <article
                  key={offer.offerId}
                  className={`travel-offer-card${
                    isSelected ? ' travel-offer-selected' : ''
                  }`}
                >
                  <div className="travel-offer-top">
                    <div>
                      <h4>
                        {offer.hotelName} — {offer.roomName}
                      </h4>
                      <p className="travel-meta">
                        {offer.offerId} · {offer.provider} · Rev #{offer.revision}
                      </p>
                    </div>
                    <div className="travel-price-box">
                      <strong>{formatUsd(offer.totalUsd)} USD</strong>
                      <span>All-in total ({offer.nights} nights)</span>
                    </div>
                  </div>

                  <p className="travel-copy">
                    {offer.bedding} · Max {offer.maxGuests} guests · Floor{' '}
                    {offer.floor} ({offer.elevatorPosition}) ·{' '}
                    {offer.availableRooms} rooms left
                  </p>
                  <p className="demo-note">
                    ${offer.nightlyRateUsd}/night · Subtotal{' '}
                    {formatUsd(offer.subtotalUsd)} + Tax{' '}
                    {formatUsd(offer.taxUsd)} (10%) · Checked{' '}
                    {formatTimestamp(offer.checkedAt)}
                  </p>
                  <p className="demo-note">Terms: {offer.refundTerms}</p>

                  {quote && quote.priceChanged && (
                    <p className="travel-reprice-pill">
                      Repriced: {formatUsd(quote.previousTotalUsd)} →{' '}
                      {formatUsd(quote.currentTotalUsd)} (
                      {quote.deltaUsd >= 0 ? '+' : ''}
                      {formatUsd(quote.deltaUsd)}) · Rev #{quote.revision}
                    </p>
                  )}

                  <div className="travel-offer-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busyAction !== null}
                      onClick={() => handleRefreshOffer(offer)}
                    >
                      <RefreshCw data-icon="inline-start" />
                      Refresh &amp; Reprice
                    </Button>
                    <Button
                      type="button"
                      variant={isSelected ? 'default' : 'secondary'}
                      size="sm"
                      onClick={() => {
                        setSelectedOfferId(offer.offerId);
                      }}
                    >
                      {isSelected ? 'Selected for stay' : 'Select offer'}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Repricing Alert + Confirmation Step */}
        {!supplierUnavailable && selectedOffer && activeQuote && (
          <div className="travel-confirm-box">
            {needsFreshApproval && (
              <Alert variant="destructive" className="travel-alert">
                <AlertTriangle />
                <AlertTitle>
                  Repricing detected — Revision #{activeQuote.revision} requires
                  fresh approval
                </AlertTitle>
                <AlertDescription>
                  <p>
                    Supplier total updated from{' '}
                    <strong>{formatUsd(activeQuote.previousTotalUsd)}</strong>{' '}
                    to <strong>{formatUsd(activeQuote.currentTotalUsd)}</strong>{' '}
                    (delta {activeQuote.deltaUsd >= 0 ? '+' : ''}
                    {formatUsd(activeQuote.deltaUsd)}). Any prior approval is
                    invalidated.
                  </p>
                  <label className="travel-approval-check">
                    <input
                      type="checkbox"
                      checked={isFreshlyApproved}
                      onChange={(e) =>
                        setApprovedQuoteKey(
                          e.target.checked ? currentQuoteKey : null,
                        )
                      }
                    />
                    <span>
                      I approve the revised all-in total of{' '}
                      {formatUsd(activeQuote.currentTotalUsd)} USD (Revision #
                      {activeQuote.revision})
                    </span>
                  </label>
                </AlertDescription>
              </Alert>
            )}

            <div className="travel-confirm-row">
              <label className="travel-field">
                <span>Traveler label (for sandbox receipt)</span>
                <input
                  type="text"
                  value={travelerName}
                  onChange={(e) => setTravelerName(e.target.value)}
                  placeholder="Alex Morgan"
                />
              </label>
              <div className="travel-confirm-meta">
                <span className="demo-note">
                  Quote {activeQuote.quoteId} · Rev #{activeQuote.revision} ·{' '}
                  {formatUsd(activeQuote.currentTotalUsd)} USD all-in
                </span>
                <Button
                  type="button"
                  disabled={
                    busyAction !== null ||
                    !isFreshlyApproved ||
                    activeQuote.status === 'booked'
                  }
                  onClick={handleBookStay}
                >
                  <CheckCircle2 data-icon="inline-start" />
                  {activeQuote.status === 'booked'
                    ? 'Already confirmed in sandbox'
                    : `Confirm Sandbox Stay (Rev #${activeQuote.revision})`}
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 4. Itinerary Summary: Sandbox Receipt vs External Supplier Handoff */}
      <section
        className="travel-boundary-grid"
        aria-label="Itinerary and demo boundary"
      >
        <div className="travel-card">
          <div className="travel-card-head">
            <h3>Sandbox Booking Receipt (TRV-...)</h3>
            <span className="travel-badge travel-badge-sandbox">
              Local SQLite sandbox only
            </span>
          </div>
          {reservations.length === 0 ? (
            <p className="demo-note">
              No sandbox stay confirmed yet. Select an offer, run Refresh &amp;
              Reprice, and confirm to issue a local TRV-... receipt.
            </p>
          ) : (
            <div className="travel-receipts-list">
              {reservations.map((res) => (
                <article key={res.reservationId} className="travel-receipt-card">
                  <div className="travel-offer-top">
                    <strong>{res.reservationId}</strong>
                    <span className="travel-badge travel-badge-live">
                      Confirmed · Rev #{res.approvedRevision}
                    </span>
                  </div>
                  <p>
                    {res.hotelName} — {res.roomName}
                  </p>
                  <p className="demo-note">
                    Guest: {res.travelerName} · {res.guests} guests ·{' '}
                    {res.checkIn} to {res.checkOut} ({res.nights} nights)
                  </p>
                  <p className="demo-note">
                    All-in total: <strong>{formatUsd(res.totalUsd)} USD</strong>{' '}
                    (Subtotal {formatUsd(res.subtotalUsd)} + Tax{' '}
                    {formatUsd(res.taxUsd)})
                  </p>
                  <p className="demo-note">
                    {res.sandboxLabel} · Created{' '}
                    {formatTimestamp(res.createdAt)}
                  </p>
                </article>
              ))}
            </div>
          )}
        </div>

        <div className="travel-card travel-card-muted">
          <div className="travel-card-head">
            <h3>External Supplier Handoff (demo boundary)</h3>
            <span className="travel-badge travel-badge-muted">
              Not connected
            </span>
          </div>
          <p className="travel-copy">
            No live hotel PMS reservation, airline ticket, ground transport
            booking, email dispatch, or payment charge is executed by this
            sandbox demo. Airport transport remains unpriced.
          </p>
          <ul className="travel-handoff-links">
            {airportOptions.map((airport) => (
              <li key={airport.code}>
                <a
                  href={airport.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {airport.code} official airport reference{' '}
                  <ExternalLink aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
