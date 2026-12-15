import { BedDouble, BaggageClaim, CarFront, ChevronDown, CircleCheck, CreditCard, Plane, PlaneTakeoff } from 'lucide-react';
import type { FlightLeg, Money } from '@/lib/travel/types';
import type { PublicOption, PublicBooking } from '@/lib/travel/state';

export function money(value: Money) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: value.currency }).format(Number(value.amount));
  } catch { return value.amount + ' ' + value.currency; }
}

// Duffel supplies local wall times. Keep those clock readings regardless of the browser time zone.
function local(value: string, dateOnly = false) {
  const match = /^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d))?/.exec(value);
  if (!match) return value;
  const instant = new Date(match[1] + 'T12:00:00Z');
  if (Number.isNaN(+instant)) return value;
  const date = instant.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return !dateOnly && match[2] ? date + ' · ' + clock(value) : date;
}
function clock(value: string) {
  const match = /T(\d\d):(\d\d)/.exec(value);
  if (!match) return value || '—';
  return (Number(match[1]) % 12 || 12) + ':' + match[2] + (Number(match[1]) < 12 ? ' AM' : ' PM');
}
// Resolve the abbreviation at the airport's wall time, including seasonal offsets.
function airportZone(time: string, zone: string) {
  if (!zone || !time) return zone;
  try {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, timeZoneName: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const utc = Date.parse(time.slice(0, 16) + ':00Z');
    const zoneAt = (instant: number) => {
      const parts = format.formatToParts(instant);
      const get = (type: string) => parts.find(part => part.type === type)?.value;
      return { clock: get('hour') + ':' + get('minute'), name: get('timeZoneName') };
    };
    const wall = time.slice(11, 16);
    const localTime = zoneAt(utc).clock;
    const offset = Date.parse('2000-01-01T' + localTime + 'Z') - Date.parse('2000-01-01T' + wall + 'Z');
    for (const day of [0, -1, 1]) {
      const candidate = utc - offset + day * 86400000;
      const result = zoneAt(candidate);
      if (result.clock === wall && new Date(candidate).toLocaleDateString('en-CA', { timeZone: zone }) === time.slice(0, 10))
        return result.name || zone;
    }
  } catch { /* Keep unfamiliar provider zone names intact. */ }
  return zone;
}
function Airport({ code, time, zone }: { code: string; time: string; zone: string }) {
  return <div><strong>{clock(time)}</strong><b>{code}</b> <span title={zone}>{airportZone(time, zone)}</span></div>;
}

function Leg({ leg, label }: { leg: FlightLeg; label: string }) {
  const duration = leg.duration.replace(/^PT/, '').replace('H', 'h ').replace('M', 'm').toLowerCase();
  const arrival = local(leg.arrive, true);
  const departure = local(leg.depart, true);
  return <div className="travel-leg">
    <h4>{label} · {departure}{arrival !== departure && ' → ' + arrival}</h4>
    <div>
      <Airport code={leg.from} time={leg.depart} zone={leg.fromZone} />
      <div className="travel-route">{duration}<span><Plane size={16} /></span>
        {leg.stops ? leg.stops + (leg.stops === 1 ? ' stop' : ' stops') : 'Nonstop'}
      </div>
      <Airport code={leg.to} time={leg.arrive} zone={leg.toZone} />
    </div>
  </div>;
}

export function TravelDetails({ lines }: { lines: string[] }) {
  return <ul>{lines.map((line, index) => <li key={index}>{line}</li>)}</ul>;
}

export function TravelQuote({ quote, cancellation = false }: { quote: PublicOption; cancellation?: boolean }) {
  const { summary, category, title, subtitle, details } = quote;
  const legs = summary?.legs;
  const rental = category === 'car' && summary?.pickup && summary?.dropoff;
  if (cancellation || (!legs?.length && !rental)) {
    return <><h2>{title}</h2><p>{subtitle}</p><div className="travel-sheet"><TravelDetails lines={details} /></div></>;
  }
  const adults = summary?.adults;
  const baggage = legs?.[0]?.baggage;
  return <>
    <div className="travel-section-heading">
      <h2>{rental ? 'Review your rental' : title}</h2>
      <p>{rental ? subtitle + ' · Local times' : [
        legs?.length === 2 ? 'Round trip' : 'One way',
        adults && adults + (adults === 1 ? ' adult' : ' adults'), legs?.[0]?.cabin.replace(/^./, c => c.toUpperCase()),
      ].filter(Boolean).join(' · ')}</p>
    </div>
    <div className="travel-sheet">
      {legs?.length ? <>
        <div className="travel-supplier"><PlaneTakeoff size={18} /><strong>{subtitle}</strong></div>
        {legs.map((leg, i) => <Leg key={i} label={i === 0 ? 'Outbound' : 'Return'} leg={leg} />)}
        {baggage && legs.every(leg => leg.baggage === baggage) &&
          <p className="travel-included"><BaggageClaim size={17} />{baggage}</p>}
      </> : rental && <>
        <div className="travel-supplier">
          <span className="travel-chip"><CarFront size={21} /></span>
          <div><h3>{title}</h3><p>{[summary.passengers && summary.passengers + ' seats',
            summary.mileage === 'unlimited' && 'Unlimited mileage'].filter(Boolean).join(' · ')}</p></div>
        </div>
        <dl className="travel-stops">
          <dt>Pickup</dt><dd>{local(summary.pickup!)}</dd>
          <dt>Return</dt><dd>{local(summary.dropoff!)}</dd>
        </dl>
        {summary.payment === 'postpaid' && <p className="travel-included"><CreditCard size={17} />Pay at counter</p>}
      </>}
      <details><summary>{rental ? 'Rental terms and locations' : 'Fare rules and flight details'} <ChevronDown size={15} /></summary>
        <TravelDetails lines={details} />
      </details>
    </div>
  </>;
}

export function Receipt({ booking, children }: { booking: PublicBooking; children: React.ReactNode }) {
  const { category, summary, title, status } = booking;
  const dates = category === 'flight' ? summary?.legs?.map(leg => leg.depart) : [summary?.pickup, summary?.dropoff];
  return <article className="travel-sheet travel-booking">
    <div className="travel-receipt-top">
      <span className="travel-chip">{category === 'flight' ? <Plane size={18} /> : category === 'stay' ? <BedDouble size={18} /> : <CarFront size={18} />}</span>
      <h3>{title}</h3>
      <span data-status={status}>{status === 'confirmed' && <CircleCheck size={15} />}{status}</span>
    </div>
    <p>{dates?.filter(Boolean).map(date => local(date!, true)).join(' – ')}</p>
    <div className="travel-reference">Reference <code>{booking.reference}</code><strong>{money(booking.total)}</strong></div>
    <details><summary>Details <ChevronDown size={15} /></summary>
      <TravelDetails lines={booking.details} />{children}
    </details>
  </article>;
}
