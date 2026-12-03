CREATE TABLE credit_accounts (
  user_id TEXT PRIMARY KEY NOT NULL,
  period TEXT NOT NULL,
  free_used INTEGER NOT NULL DEFAULT 0 CHECK (free_used >= 0),
  paid_balance INTEGER NOT NULL DEFAULT 0 CHECK (paid_balance >= 0),
  updated_at INTEGER NOT NULL
);

CREATE TABLE credit_usage (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  cost INTEGER NOT NULL CHECK (cost > 0),
  source TEXT NOT NULL CHECK (source IN ('free','paid','refund','grant')),
  rpc_request_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX credit_usage_user_created ON credit_usage(user_id, created_at);

CREATE TABLE credit_grants (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  reference TEXT UNIQUE NOT NULL,
  provider TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE animation_entitlements (
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  source TEXT NOT NULL,
  reference TEXT NOT NULL,
  granted_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY(user_id, scope)
);

-- Keep processed references even if a newer grant supersedes the entitlement
-- or an operator revokes it.
CREATE TABLE animation_grant_references (
  reference TEXT PRIMARY KEY NOT NULL,
  id TEXT NOT NULL
);
