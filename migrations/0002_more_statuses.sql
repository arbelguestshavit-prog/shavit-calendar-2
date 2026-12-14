-- More booking statuses (as in B-On / EZGO): new/pending, confirmed, checked in,
-- checked out, cancelled. SQLite cannot change a CHECK, so the table is rebuilt.
CREATE TABLE bookings_new (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('stay', 'block', 'meal')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'checkedin', 'checkedout', 'cancelled')),
  source TEXT NOT NULL,
  unit INTEGER REFERENCES units(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  guest_id TEXT,
  ext_ref TEXT,
  beds24_id TEXT,
  pay_token TEXT,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  group_id TEXT                                 -- linked units booked together
);
INSERT INTO bookings_new (id, kind, status, source, unit, date_from, date_to, guest_id, ext_ref, beds24_id, pay_token, data, created_at, updated_at)
  SELECT id, kind, status, source, unit, date_from, date_to, guest_id, ext_ref, beds24_id, pay_token, data, created_at, updated_at FROM bookings;
DROP TABLE bookings;
ALTER TABLE bookings_new RENAME TO bookings;
CREATE INDEX bookings_unit_dates ON bookings(unit, date_from, date_to);
CREATE INDEX bookings_dates ON bookings(date_from, date_to);
CREATE UNIQUE INDEX bookings_pay_token ON bookings(pay_token);
CREATE INDEX bookings_beds24 ON bookings(beds24_id);
CREATE INDEX bookings_ext_ref ON bookings(ext_ref);
CREATE INDEX bookings_guest ON bookings(guest_id);
CREATE INDEX bookings_group ON bookings(group_id);
