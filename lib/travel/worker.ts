import { randomUUID } from 'node:crypto';
import { travelStore, type StateStore } from './store';
import { notifyTravelChange } from './events';
import type { TravelProvider, TravelBooking } from './types';
import type { Operation } from './state';

export async function dispatchSession(id: string, provider: TravelProvider) {
  const processed = await processSession(travelStore, provider, id);
  if (processed) await notifyTravelChange(id);
  return processed;
}

/** One durable Redis queue item. A crashed dispatch is reconciled, never blindly resubmitted. */
export async function processSession(store: StateStore, provider: TravelProvider, id: string) {
  const lease = randomUUID();
  const op = await store.update(id, s => {
    const item = s.operations.find(o => o.status === 'queued' || (o.status === 'running' && (o.leaseUntil || 0) < Date.now()) || (o.status === 'reconciling' && (o.nextCheck || 0) < Date.now()));
    if (!item) return null;
    const wasQueued = item.status === 'queued';
    item.status = wasQueued ? 'running' : 'reconciling';
    item.lease = lease; item.leaseUntil = Date.now() + 180000; item.nextCheck = Date.now() + 180000;
    return structuredClone(item);
  });
  if (!op) return false;
  let result: TravelBooking | null = null;
  let status: Operation['status'] = 'reconciling';
  let message = 'Checking the provider result. Please do not submit again.';
  try {
    if (op.status === 'reconciling') {
      if (op.kind === 'cancel' && op.booking) {
        result = await provider.retrieve(op.booking);
        if (result.status !== 'cancelled') result = null;
      } else result = op.booking ? await provider.retrieve(op.booking) : await provider.reconcile(op.quote, op.id);
    } else if (op.kind === 'cancel' && op.booking && op.cancellation) result = await provider.cancel(op.booking, op.cancellation);
    else result = await provider.book(op.quote, op.id);
    if (result && (op.kind === 'cancel' ? result.status === 'cancelled' : result.status === 'confirmed')) { status = 'completed'; message = result.status === 'cancelled' ? 'Test reservation canceled.' : 'Test reservation confirmed. No real ticket or charge.'; }
    else if (result?.status === 'failed') { status = 'failed'; message = 'The provider rejected this test reservation.'; }
  } catch (error) {
    const e = error as { uncertain?: boolean; code?: string };
    if (e.uncertain === false && op.status !== 'reconciling') { status = 'failed'; message = 'The provider rejected the request. Refresh the options before trying again.'; }
  }
  await store.update(id, s => {
    const current = s.operations.find(o => o.id === op.id);
    if (!current || current.lease !== lease) return;
    current.status = status; current.message = message; current.nextCheck = Date.now() + 30000;
    current.leaseUntil = undefined;
    if (result) {
      current.bookingId = result.id; current.booking = result;
      const index = s.bookings.findIndex(b => b.id === result!.id);
      if (index < 0) s.bookings.push(result); else s.bookings[index] = result;
    }
    s.view = status === 'completed' ? 'receipt' : status === 'failed' ? 'results' : 'operation_pending';
  });
  return true;
}
