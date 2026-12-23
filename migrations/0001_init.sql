CREATE TABLE invites (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  daily_limit INTEGER NOT NULL DEFAULT 10,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Photos made by each invited person, per UTC day.
CREATE TABLE usage (
  day TEXT NOT NULL,
  code TEXT NOT NULL REFERENCES invites (code),
  photos INTEGER NOT NULL,
  PRIMARY KEY (day, code)
);

-- Neurons reserved by the whole app, per UTC day. Keeps it inside the free allowance.
CREATE TABLE spend (
  day TEXT PRIMARY KEY,
  neurons INTEGER NOT NULL
);
