-- Platform-wide market condition switches, independent of investor/investment records.
CREATE TABLE IF NOT EXISTS market_conditions (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  high_volatility_enabled boolean NOT NULL DEFAULT false,
  slow_signal_enabled boolean NOT NULL DEFAULT false,
  updated_by integer,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO market_conditions (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;
