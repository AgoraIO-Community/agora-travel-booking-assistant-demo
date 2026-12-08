import { workspaceSessionCookie } from '../lib/workspace-session';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { getDemoDates } from '../lib/prompt-context';
import { SCENARIO_KNOWLEDGE } from '../lib/scenario-knowledge';
import { closeSandboxDbForPath } from '../lib/sandbox-db';
import { signDemoSessionToken } from '../lib/session-auth';
import {
  getWorkspaceSnapshot,
  resetSandboxForParticipant,
  setSupplierSimulation,
} from '../lib/travel-store';
import { POST as toolPost } from '../app/api/tools/[tool]/route';
import {
  GET as workspaceGet,
  POST as workspacePost,
} from '../app/api/workspace/route';

async function callTool(
  tool: string,
  body: Record<string, unknown>,
  sessionToken?: string,
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (sessionToken) {
    headers['X-Demo-Session'] = sessionToken;
  }
  const req = new NextRequest(`http://localhost/api/tools/${tool}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const res = await toolPost(req, { params: Promise.resolve({ tool }) });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

async function main() {
  const originalDbPath = process.env.SCENARIO_DB_PATH;
  const originalCert = process.env.NEXT_AGORA_APP_CERTIFICATE;
  const originalBraveKey = process.env.BRAVE_SEARCH_API_KEY;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'travel-domain-'));
  const dbPath = path.join(tempDir, 'travel.sqlite');
  process.env.SCENARIO_DB_PATH = dbPath;
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
  delete process.env.BRAVE_SEARCH_API_KEY;

  const participantA = 'traveler-alpha-101';
  const participantB = 'traveler-beta-202';
  const tokenA = signDemoSessionToken({
    channelName: 'chan-alpha',
    requesterId: participantA,
    secret: process.env.NEXT_AGORA_APP_CERTIFICATE,
  });
  const tokenB = signDemoSessionToken({
    channelName: 'chan-beta',
    requesterId: participantB,
    secret: process.env.NEXT_AGORA_APP_CERTIFICATE,
  });

  try {
    const dates = getDemoDates(SCENARIO_KNOWLEDGE.timeZone);
    const checkIn = dates[0];
    const checkOut = dates[1];

    // 0. Unauthenticated tool calls fail closed with 401
    const unauthRes = await callTool('search_hotel_offers', {
      checkIn,
      checkOut,
      guests: 2,
    });
    assert.equal(unauthRes.status, 401);

    // 1. Search tonight's hotel offers -> verify seeded inventory, totals, and unpriced transport
    const searchRes = await callTool(
      'search_hotel_offers',
      {
        origin: 'Boston (BOS)',
        destination: 'Bar Harbor / Acadia, Maine',
        checkIn,
        checkOut,
        guests: 2,
      },
      tokenA,
    );
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.json.ok, true);
    assert.equal(searchRes.json.status, 'offers_found');
    assert.equal(searchRes.json.source, 'sandbox');

    const offers = searchRes.json.offers as Array<{
      offerId: string;
      roomId: string;
      nightlyRateUsd: number;
      subtotalUsd: number;
      taxUsd: number;
      totalUsd: number;
      revision: number;
      provider: string;
      refundTerms: string;
      checkedAt: string;
      availableRooms: number;
      latestQuoteId: string;
    }>;

    const expectedSeededRooms = SCENARIO_KNOWLEDGE.demoHotels.flatMap((h) => [
      ...h.rooms,
    ]);
    assert.equal(offers.length, expectedSeededRooms.length);

    for (const offer of offers) {
      const seededRoom = expectedSeededRooms.find((r) => r.id === offer.roomId);
      assert.ok(seededRoom, `Missing seeded room for ${offer.roomId}`);
      assert.equal(offer.nightlyRateUsd, seededRoom.nightlyRateUsd);
      assert.equal(offer.availableRooms, seededRoom.initialDemoRoomsPerNight);
      assert.equal(offer.subtotalUsd, seededRoom.nightlyRateUsd);
      assert.equal(
        offer.taxUsd,
        Math.round(seededRoom.nightlyRateUsd * 10) / 100,
      );
      assert.equal(
        offer.totalUsd,
        Math.round((offer.subtotalUsd + offer.taxUsd) * 100) / 100,
      );
      assert.equal(offer.revision, 1);
      assert.equal(offer.provider, 'Sandbox Lodging Supplier');
      assert.ok(offer.refundTerms.length > 0);
      assert.ok(!Number.isNaN(Date.parse(offer.checkedAt)));
      assert.ok(offer.offerId.startsWith('OFR-'));
      assert.ok(offer.latestQuoteId.startsWith('QTE-'));
    }

    const airports = searchRes.json.airportOptions as Array<{
      code: string;
      transportStatus: string;
      transportLabel: string;
    }>;
    assert.deepEqual(
      airports.map((a) => a.code),
      ['BHB', 'BGR', 'PWM'],
    );
    for (const airport of airports) {
      assert.equal(airport.transportStatus, 'unpriced');
      assert.equal(
        airport.transportLabel,
        'Unpriced — no live flight/transport offer connected',
      );
    }

    // Verify budget filtering works against all-in total
    const budgetSearch = await callTool(
      'search_hotel_offers',
      {
        checkIn,
        checkOut,
        guests: 2,
        maxBudgetUsd: 200,
      },
      tokenA,
    );
    const budgetOffers = budgetSearch.json.offers as Array<{
      roomId: string;
      totalUsd: number;
    }>;
    assert.equal(budgetOffers.length, 1);
    assert.equal(budgetOffers[0].roomId, 'woodland-twin');
    assert.ok(budgetOffers[0].totalUsd <= 200);

    // Re-search full list for participant A and pick Harbor King
    const fullSearch = await callTool(
      'search_hotel_offers',
      { checkIn, checkOut, guests: 2 },
      tokenA,
    );
    const fullOffers = fullSearch.json.offers as typeof offers;
    const targetOffer = fullOffers.find((o) => o.roomId === 'harbor-king')!;
    assert.ok(targetOffer);

    // Cross-participant ownership isolation -> 403
    const crossRefresh = await callTool(
      'refresh_offer',
      { offerId: targetOffer.offerId },
      tokenB,
    );
    assert.equal(crossRefresh.status, 403);
    assert.equal(crossRefresh.json.status, 'forbidden');

    const crossBook = await callTool(
      'book_demo_stay',
      {
        quoteId: targetOffer.latestQuoteId,
        approvedRevision: 1,
        travelerName: 'Spoofer',
        confirmationId: 'cross-scope-attempt',
      },
      tokenB,
    );
    assert.equal(crossBook.status, 403);
    assert.equal(crossBook.json.status, 'forbidden');

    // 2. Simulate +$30 price increase, refresh_offer, reject stale rev 1, approve rev 2, replay idempotently
    setSupplierSimulation({
      priceDeltaUsdByOffer: { [targetOffer.offerId]: 30 },
    });

    const refreshed = await callTool(
      'refresh_offer',
      { offerId: targetOffer.offerId },
      tokenA,
    );
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.json.ok, true);
    assert.equal(refreshed.json.status, 'repriced');
    assert.equal(refreshed.json.priceChanged, true);
    assert.equal(refreshed.json.deltaUsd, 30);
    assert.equal(refreshed.json.revision, 2);
    assert.equal(refreshed.json.requiresFreshApproval, true);
    assert.equal(refreshed.json.previousTotalUsd, targetOffer.totalUsd);
    assert.equal(refreshed.json.currentTotalUsd, targetOffer.totalUsd + 30);

    const newQuoteId = String(refreshed.json.quoteId);
    assert.ok(newQuoteId.startsWith('QTE-'));

    // Stale approval (revision 1) must be rejected with 0 reservations written
    const staleNewQuoteAttempt = await callTool(
      'book_demo_stay',
      {
        quoteId: newQuoteId,
        approvedRevision: 1,
        travelerName: 'Alex Morgan',
        confirmationId: 'conf-stale-attempt',
      },
      tokenA,
    );
    assert.equal(staleNewQuoteAttempt.status, 200);
    assert.equal(staleNewQuoteAttempt.json.ok, false);
    assert.equal(
      staleNewQuoteAttempt.json.status,
      'reprice_approval_required',
    );
    assert.equal(getWorkspaceSnapshot(participantA).reservations.length, 0);

    const staleOldQuoteAttempt = await callTool(
      'book_demo_stay',
      {
        quoteId: targetOffer.latestQuoteId,
        approvedRevision: 1,
        travelerName: 'Alex Morgan',
        confirmationId: 'conf-old-quote-attempt',
      },
      tokenA,
    );
    assert.equal(staleOldQuoteAttempt.json.ok, false);
    assert.equal(
      staleOldQuoteAttempt.json.status,
      'reprice_approval_required',
    );
    assert.equal(getWorkspaceSnapshot(participantA).reservations.length, 0);

    // Approve revised revision 2 -> commits 1 durable sandbox reservation
    const confirmed = await callTool(
      'book_demo_stay',
      {
        quoteId: newQuoteId,
        approvedRevision: 2,
        travelerName: 'Alex Morgan',
        confirmationId: 'conf-acadia-2',
      },
      tokenA,
    );
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.json.ok, true);
    assert.equal(confirmed.json.status, 'confirmed');
    assert.equal(confirmed.json.idempotentReplay, false);

    const reservation = confirmed.json.reservation as {
      reservationId: string;
      approvedRevision: number;
      totalUsd: number;
      source: string;
      isExternalBooking: boolean;
      externalHandoff: { status: string };
    };
    assert.ok(reservation.reservationId.startsWith('TRV-'));
    assert.equal(reservation.approvedRevision, 2);
    assert.equal(reservation.totalUsd, targetOffer.totalUsd + 30);
    assert.equal(reservation.source, 'sandbox');
    assert.equal(reservation.isExternalBooking, false);
    assert.equal(reservation.externalHandoff.status, 'not_connected');

    const afterBookSnap = getWorkspaceSnapshot(participantA);
    assert.equal(afterBookSnap.reservations.length, 1);
    const bookedOffer = afterBookSnap.offers.find(
      (o) => o.offerId === targetOffer.offerId,
    )!;
    assert.equal(
      bookedOffer.availableRooms,
      targetOffer.availableRooms - 1,
      'Nightly inventory must decrement by 1 after confirmed booking',
    );

    // Idempotent replay returns exact same TRV-... without double-decrementing inventory
    const replay = await callTool(
      'book_demo_stay',
      {
        quoteId: newQuoteId,
        approvedRevision: 2,
        travelerName: 'Alex Morgan',
        confirmationId: 'conf-acadia-2',
      },
      tokenA,
    );
    assert.equal(replay.status, 200);
    assert.equal(replay.json.ok, true);
    assert.equal(replay.json.idempotentReplay, true);
    assert.equal(
      (replay.json.reservation as { reservationId: string }).reservationId,
      reservation.reservationId,
    );
    const afterReplaySnap = getWorkspaceSnapshot(participantA);
    assert.equal(afterReplaySnap.reservations.length, 1);
    assert.equal(
      afterReplaySnap.offers.find((o) => o.offerId === targetOffer.offerId)!
        .availableRooms,
      targetOffer.availableRooms - 1,
    );

    const changedReplay = await callTool('book_demo_stay', {
      quoteId: newQuoteId,
      approvedRevision: 2,
      travelerName: 'Different Traveler',
      confirmationId: 'conf-acadia-2',
    }, tokenA);
    assert.equal(changedReplay.status, 409);
    assert.equal(changedReplay.json.status, 'confirmation_conflict');

    resetSandboxForParticipant('unrelated-participant');
    const afterForeignReset = getWorkspaceSnapshot(participantA);
    assert.equal(afterForeignReset.reservations.length, 1);
    assert.equal(afterForeignReset.offers.find((o) => o.offerId === targetOffer.offerId)?.availableRooms,
      targetOffer.availableRooms - 1);

    // 3. Force supplier outage -> supplier_unavailable with zero fabricated offers
    setSupplierSimulation({ unavailable: true });

    const outageSearch = await callTool(
      'search_hotel_offers',
      { checkIn, checkOut, guests: 2 },
      tokenA,
    );
    assert.equal(outageSearch.status, 200);
    assert.equal(outageSearch.json.ok, false);
    assert.equal(outageSearch.json.status, 'supplier_unavailable');
    assert.deepEqual(outageSearch.json.offers, []);

    const outageRefresh = await callTool(
      'refresh_offer',
      { offerId: targetOffer.offerId },
      tokenA,
    );
    assert.equal(outageRefresh.status, 200);
    assert.equal(outageRefresh.json.ok, false);
    assert.equal(outageRefresh.json.status, 'supplier_unavailable');

    // 4. Guidance helper (offline fallback) + workspace HTTP route sync check
    const guidanceRes = await callTool(
      'search_travel_guidance',
      { query: 'BHB vs BGR airport and Acadia park' },
      tokenA,
    );
    assert.equal(guidanceRes.status, 200);
    assert.equal(guidanceRes.json.ok, true);
    assert.equal(guidanceRes.json.guidanceOnly, true);
    assert.ok(!Number.isNaN(Date.parse(String(guidanceRes.json.retrievedAt))));
    assert.ok((guidanceRes.json.items as unknown[]).length >= 3);

    const wsGetRes = await workspaceGet(
      new NextRequest(
        `http://localhost/api/workspace?participantId=${participantB}`,
        { headers: { cookie: workspaceSessionCookie(participantA) } },
      ),
    );
    assert.equal(wsGetRes.status, 200);
    const wsSnap = (await wsGetRes.json()) as {
      simulation: { unavailable: boolean };
      offers: unknown[];
      reservations: unknown[];
    };
    assert.equal(wsSnap.simulation.unavailable, true);
    assert.deepEqual(wsSnap.offers, []);
    assert.equal(wsSnap.reservations.length, 1);

    const wsResetRes = await workspacePost(
      new NextRequest('http://localhost/api/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: workspaceSessionCookie(participantA) },
        body: JSON.stringify({
          action: 'set_simulation',
          participantId: participantB,
          clearOverrides: true,
        }),
      }),
    );
    assert.equal(wsResetRes.status, 200);
    const wsResetBody = (await wsResetRes.json()) as {
      ok: boolean;
      snapshot: { simulation: { unavailable: boolean } };
    };
    assert.equal(wsResetBody.ok, true);
    assert.equal(wsResetBody.snapshot.simulation.unavailable, false);

    console.log('Domain store, repricing, idempotency & outage checks passed');
  } finally {
    closeSandboxDbForPath(dbPath);
    fs.rmSync(tempDir, { recursive: true, force: true });
    if (originalDbPath === undefined) {
      delete process.env.SCENARIO_DB_PATH;
    } else {
      process.env.SCENARIO_DB_PATH = originalDbPath;
    }
    if (originalCert === undefined) {
      delete process.env.NEXT_AGORA_APP_CERTIFICATE;
    } else {
      process.env.NEXT_AGORA_APP_CERTIFICATE = originalCert;
    }
    if (originalBraveKey === undefined) {
      delete process.env.BRAVE_SEARCH_API_KEY;
    } else {
      process.env.BRAVE_SEARCH_API_KEY = originalBraveKey;
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
