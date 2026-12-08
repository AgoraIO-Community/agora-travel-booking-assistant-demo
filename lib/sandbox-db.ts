import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getDemoDates } from './prompt-context';
import { SCENARIO_KNOWLEDGE } from './scenario-knowledge';

const DEFAULT_DB_FILENAME = '03-travel-booking.sqlite';
const dbCache = new Map<string, DatabaseSync>();

export function resolveSandboxDbPath(): string {
  const configured = process.env.SCENARIO_DB_PATH?.trim();
  if (configured) {
    return configured === ':memory:' ? ':memory:' : path.resolve(configured);
  }
  return path.resolve(
    path.join(process.cwd(), '.scenario-data', DEFAULT_DB_FILENAME),
  );
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS nightly_inventory (
      hotel_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      stay_date TEXT NOT NULL,
      available_rooms INTEGER NOT NULL CHECK (available_rooms >= 0),
      base_rate_usd INTEGER NOT NULL CHECK (base_rate_usd > 0),
      PRIMARY KEY (room_id, stay_date)
    );

    CREATE TABLE IF NOT EXISTS supplier_overrides (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      unavailable INTEGER NOT NULL DEFAULT 0,
      price_delta_by_offer_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS travel_briefs (
      participant_id TEXT PRIMARY KEY,
      origin TEXT NOT NULL,
      destination TEXT NOT NULL,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      guests INTEGER NOT NULL,
      max_budget_usd REAL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_offers (
      offer_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      hotel_id TEXT NOT NULL,
      hotel_name TEXT NOT NULL,
      room_id TEXT NOT NULL,
      room_name TEXT NOT NULL,
      max_guests INTEGER NOT NULL,
      bedding TEXT NOT NULL,
      floor INTEGER NOT NULL,
      elevator_position TEXT NOT NULL,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      nights INTEGER NOT NULL,
      guests INTEGER NOT NULL,
      nightly_rate_usd INTEGER NOT NULL,
      tax_percent REAL NOT NULL,
      base_subtotal_usd REAL NOT NULL,
      base_tax_usd REAL NOT NULL,
      base_total_usd REAL NOT NULL,
      current_subtotal_usd REAL NOT NULL,
      current_tax_usd REAL NOT NULL,
      current_total_usd REAL NOT NULL,
      currency TEXT NOT NULL,
      revision INTEGER NOT NULL,
      provider TEXT NOT NULL,
      refund_terms TEXT NOT NULL,
      checked_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS offer_quotes (
      quote_id TEXT PRIMARY KEY,
      offer_id TEXT NOT NULL,
      participant_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      previous_total_usd REAL NOT NULL,
      current_total_usd REAL NOT NULL,
      price_changed INTEGER NOT NULL,
      delta_usd REAL NOT NULL,
      requires_fresh_approval INTEGER NOT NULL,
      status TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      FOREIGN KEY (offer_id) REFERENCES supplier_offers(offer_id)
    );

    CREATE TABLE IF NOT EXISTS demo_reservations (
      reservation_id TEXT PRIMARY KEY,
      participant_id TEXT NOT NULL,
      confirmation_id TEXT NOT NULL,
      offer_id TEXT NOT NULL,
      quote_id TEXT NOT NULL,
      approved_revision INTEGER NOT NULL,
      traveler_name TEXT NOT NULL,
      hotel_id TEXT NOT NULL,
      hotel_name TEXT NOT NULL,
      room_id TEXT NOT NULL,
      room_name TEXT NOT NULL,
      origin TEXT NOT NULL,
      destination TEXT NOT NULL,
      check_in TEXT NOT NULL,
      check_out TEXT NOT NULL,
      nights INTEGER NOT NULL,
      guests INTEGER NOT NULL,
      subtotal_usd REAL NOT NULL,
      tax_usd REAL NOT NULL,
      total_usd REAL NOT NULL,
      currency TEXT NOT NULL,
      provider TEXT NOT NULL,
      refund_terms TEXT NOT NULL,
      source TEXT NOT NULL,
      sandbox_label TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (participant_id, confirmation_id)
    );
  `);

  db.prepare(
    `INSERT OR IGNORE INTO supplier_overrides (id, unavailable, price_delta_by_offer_json, updated_at)
     VALUES (1, 0, '{}', ?)`,
  ).run(new Date().toISOString());
}

export function ensureDemoWindowSeeded(
  db: DatabaseSync,
  now = new Date(),
): void {
  const dates = getDemoDates(SCENARIO_KNOWLEDGE.timeZone, now);
  const expectedRooms = SCENARIO_KNOWLEDGE.demoHotels.flatMap((h) => [
    ...h.rooms,
  ]).length;

  const firstCountRow = db
    .prepare(
      'SELECT COUNT(*) AS cnt FROM nightly_inventory WHERE stay_date = ?',
    )
    .get(dates[0]) as { cnt: number };
  const lastCountRow = db
    .prepare(
      'SELECT COUNT(*) AS cnt FROM nightly_inventory WHERE stay_date = ?',
    )
    .get(dates[dates.length - 1]) as { cnt: number };

  if (
    firstCountRow.cnt >= expectedRooms &&
    lastCountRow.cnt >= expectedRooms
  ) {
    return;
  }

  const insert = db.prepare(`
    INSERT OR IGNORE INTO nightly_inventory (hotel_id, room_id, stay_date, available_rooms, base_rate_usd)
    VALUES (?, ?, ?, ?, ?)
  `);

  withImmediateTransaction(db, () => {
    for (const hotel of SCENARIO_KNOWLEDGE.demoHotels) {
      for (const room of hotel.rooms) {
        for (const stayDate of dates) {
          insert.run(
            hotel.id,
            room.id,
            stayDate,
            room.initialDemoRoomsPerNight,
            room.nightlyRateUsd,
          );
        }
      }
    }
  });
}

export function withImmediateTransaction<T>(
  db: DatabaseSync,
  fn: () => T,
): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if connection already rolled back.
    }
    throw error;
  }
}

/**
 * Returns the cached SQLite DatabaseSync instance for the current SCENARIO_DB_PATH,
 * initializing schema and seeding nightly inventory on first open.
 */
export function getSandboxDb(): DatabaseSync {
  const dbPath = resolveSandboxDbPath();
  const cached = dbCache.get(dbPath);
  if (cached) {
    if (dbPath === ':memory:' || fs.existsSync(dbPath)) {
      ensureDemoWindowSeeded(cached);
      return cached;
    }
    try {
      cached.close();
    } catch {
      // Ignore close failures on stale handles.
    }
    dbCache.delete(dbPath);
  }

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  initializeSchema(db);
  ensureDemoWindowSeeded(db);
  dbCache.set(dbPath, db);
  return db;
}

export function closeSandboxDbForPath(dbPath = resolveSandboxDbPath()): void {
  const cached = dbCache.get(dbPath);
  if (cached) {
    try {
      cached.close();
    } catch {
      // Ignore close errors.
    }
    dbCache.delete(dbPath);
  }
}
