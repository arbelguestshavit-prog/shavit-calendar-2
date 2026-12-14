-- Shavit calendar, stage 2: database (Cloudflare D1 = SQLite).
-- Columns that we search or check by are real columns; the rest of each
-- record is kept as JSON in "data", in the same shape the screens use.

CREATE TABLE units (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  base_guests INTEGER NOT NULL,
  max_guests INTEGER NOT NULL,
  beds24_room_id INTEGER          -- filled in when Beds24 is really connected
);

CREATE TABLE guests (
  id TEXT PRIMARY KEY,
  phone_key TEXT,                 -- phone in 9725XXXXXXXX form, to find returning guests
  name TEXT NOT NULL,
  blacklist INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX guests_phone ON guests(phone_key);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('stay', 'block', 'meal')),
  status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
  source TEXT NOT NULL,
  unit INTEGER REFERENCES units(id),            -- NULL = in the "parking" strip
  date_from TEXT NOT NULL,                      -- YYYY-MM-DD, arrival
  date_to TEXT NOT NULL,                        -- YYYY-MM-DD, departure (not a night)
  guest_id TEXT,
  ext_ref TEXT,                                 -- Booking.com reference (BDC-...)
  beds24_id TEXT,                               -- Beds24 booking id
  pay_token TEXT,                               -- secret part of the permanent payment link
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX bookings_unit_dates ON bookings(unit, date_from, date_to);
CREATE INDEX bookings_dates ON bookings(date_from, date_to);
CREATE UNIQUE INDEX bookings_pay_token ON bookings(pay_token);
CREATE INDEX bookings_beds24 ON bookings(beds24_id);
CREATE INDEX bookings_ext_ref ON bookings(ext_ref);
CREATE INDEX bookings_guest ON bookings(guest_id);

-- Rate periods ("מחירונים"): prices per unit/plan/day-type, extra person,
-- Booking.com % over direct, default minimum nights, length-of-stay discounts.
CREATE TABLE rate_periods (
  id TEXT PRIMARY KEY,
  pos INTEGER NOT NULL,           -- later position wins when periods overlap
  data TEXT NOT NULL
);

-- A price set by hand for one unit, one day, one plan (beats the period).
CREATE TABLE day_prices (
  plan TEXT NOT NULL CHECK (plan IN ('direct', 'booking')),
  unit INTEGER NOT NULL,          -- 0 = the whole compound
  date TEXT NOT NULL,
  price INTEGER,
  extra INTEGER,
  PRIMARY KEY (plan, unit, date)
);

-- Per-day rules: stop-sell, minimum nights, no arrival (CTA), no departure (CTD).
CREATE TABLE day_rules (
  unit INTEGER NOT NULL,          -- 0 = the whole compound
  date TEXT NOT NULL,
  data TEXT NOT NULL,             -- {"closed":true,"minNights":2,"cta":true,"ctd":false}
  PRIMARY KEY (unit, date)
);

CREATE TABLE day_notes (
  date TEXT PRIMARY KEY,
  text TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,           -- settings, addonCatalog, wholeClosed
  value TEXT NOT NULL
);

-- Every call to an outside service (all mocked for now), newest first on screen.
CREATE TABLE api_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  service TEXT NOT NULL,
  method TEXT NOT NULL,
  url TEXT NOT NULL,
  request TEXT,
  response TEXT
);

-- Payment provider callbacks, so the same payment is never recorded twice.
CREATE TABLE payment_events (
  provider TEXT NOT NULL,
  ref TEXT NOT NULL,
  booking_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  amount INTEGER NOT NULL,
  payload TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (provider, ref)
);

-- Every message from the channel manager, with what we did with it.
CREATE TABLE channel_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at TEXT NOT NULL,
  source TEXT NOT NULL,           -- webhook / pull / simulation
  payload TEXT NOT NULL,
  result TEXT
);
