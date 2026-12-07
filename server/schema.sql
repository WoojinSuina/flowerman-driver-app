-- FLOWERMAN office database (Cloudflare D1 / SQLite).
-- Money is always whole cents. Every invoice line is kept forever (never only totals).

CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  no_returns INTEGER NOT NULL DEFAULT 0,
  cost_to_make INTEGER,            -- FLOWERMAN's own cost; never printed
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Usual price per preset set (regular / val / mom); new stores start from these.
CREATE TABLE IF NOT EXISTS usual_prices (
  product_id TEXT NOT NULL, season TEXT NOT NULL,
  price INTEGER NOT NULL, retail INTEGER,
  PRIMARY KEY (product_id, season)
);

CREATE TABLE IF NOT EXISTS stores (
  num INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  addr TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'cash',   -- cash | consign
  kind TEXT NOT NULL DEFAULT 'gas',    -- gas | salon
  active INTEGER NOT NULL DEFAULT 1
);

-- What a store pays FLOWERMAN (price) and its shelf sticker (retail), per preset set.
CREATE TABLE IF NOT EXISTS prices (
  store_num INTEGER NOT NULL, product_id TEXT NOT NULL, season TEXT NOT NULL,
  price INTEGER NOT NULL, retail INTEGER,
  PRIMARY KEY (store_num, product_id, season)
);

CREATE TABLE IF NOT EXISTS presets (
  store_num INTEGER NOT NULL, product_id TEXT NOT NULL, season TEXT NOT NULL,
  qty INTEGER NOT NULL,
  PRIMARY KEY (store_num, product_id, season)
);

CREATE TABLE IF NOT EXISTS routes (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS route_stops (
  route_id TEXT NOT NULL, store_num INTEGER NOT NULL, pos INTEGER NOT NULL,
  PRIMARY KEY (route_id, store_num)
);

-- Consignment stores that still hold flowers from a PAPER invoice when the app starts.
CREATE TABLE IF NOT EXISTS consign_start (
  store_num INTEGER PRIMARY KEY, invoice_no TEXT NOT NULL, date TEXT NOT NULL, qty TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY, driver TEXT NOT NULL DEFAULT '', route_id TEXT,
  block_start INTEGER, block_end INTEGER, last_seen TEXT
);

CREATE TABLE IF NOT EXISTS invoices (
  key TEXT PRIMARY KEY,               -- "<no>:<kind>"
  no TEXT NOT NULL, kind TEXT NOT NULL,
  store_num INTEGER NOT NULL, route TEXT NOT NULL, season TEXT NOT NULL,
  delivery_date TEXT NOT NULL, visit_date TEXT NOT NULL,
  version INTEGER NOT NULL,
  due INTEGER NOT NULL, paid INTEGER, method TEXT,
  driver TEXT NOT NULL DEFAULT '', device_id TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,                 -- the whole invoice as the phone saved it, incl. history
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inv_visit ON invoices (visit_date);
CREATE INDEX IF NOT EXISTS inv_store ON invoices (store_num, kind, delivery_date);

-- One row per product per invoice (current version). Old versions stay in invoices.body history.
CREATE TABLE IF NOT EXISTS invoice_lines (
  invoice_key TEXT NOT NULL, product_id TEXT NOT NULL,
  kind TEXT NOT NULL, store_num INTEGER NOT NULL, route TEXT NOT NULL, season TEXT NOT NULL,
  delivery_date TEXT NOT NULL, visit_date TEXT NOT NULL,
  name TEXT NOT NULL, price INTEGER NOT NULL, retail INTEGER,
  delivered INTEGER NOT NULL, returned INTEGER NOT NULL,
  last_delivered INTEGER, sold INTEGER,
  PRIMARY KEY (invoice_key, product_id)
);
CREATE INDEX IF NOT EXISTS line_visit ON invoice_lines (visit_date);

CREATE TABLE IF NOT EXISTS money_counts (
  bundle_id TEXT PRIMARY KEY, route TEXT NOT NULL, date TEXT NOT NULL,
  versions INTEGER NOT NULL, driver TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, received_at TEXT NOT NULL
);
