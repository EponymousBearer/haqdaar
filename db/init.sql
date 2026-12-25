CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- "Today" is always decided here, in Karachi time. The API and workers use CURRENT_DATE
-- and never work out dates themselves. Applies to every new connection.
ALTER DATABASE khidmat SET timezone = 'Asia/Karachi';

CREATE TABLE ngos (
  id   text PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE locations (
  id         serial PRIMARY KEY,
  ngo_id     text NOT NULL REFERENCES ngos(id),
  name       text NOT NULL,
  area       text,
  base_meals int DEFAULT 500          -- used only by the seed script
);

-- The ledger is the source of truth AND the outbox.
-- Every row carries the hash of the row before it, so history cannot be
-- edited without breaking the chain. Payloads must never contain names,
-- CNICs or phone numbers: this table is exported for public verification.
CREATE TABLE ledger (
  seq        bigserial PRIMARY KEY,   -- global order, used only by the relay
  chain_id   text NOT NULL,           -- one chain per branch ("branch-3"), plus "hq"
  chain_seq  bigint NOT NULL,         -- position inside that chain: 1, 2, 3...
  ngo_id     text NOT NULL,
  type       text NOT NULL,
  subject_id text,
  payload    jsonb NOT NULL,
  body       text NOT NULL,           -- exact canonical string that was hashed
  client_id  text UNIQUE,             -- idempotency key from the device
  prev_hash  text NOT NULL,
  hash       text NOT NULL,
  published  boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chain_id, chain_seq)
);
CREATE INDEX ledger_unpublished ON ledger(seq) WHERE NOT published;

CREATE TABLE households (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ngo_id      text NOT NULL REFERENCES ngos(id),
  head_name   text,
  name_roman  text,
  father_name text,
  phone       text,
  cnic_token  text,                   -- HMAC of the CNIC; the CNIC itself is never stored
  phone_token text,
  cnic_last4  text,
  address     text,
  area        text,
  family_size int,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX households_cnic  ON households(cnic_token);
CREATE INDEX households_phone ON households(phone_token);

CREATE TABLE requests (
  id           uuid PRIMARY KEY,
  client_id    text UNIQUE NOT NULL,
  ngo_id       text NOT NULL REFERENCES ngos(id),
  location_id  int REFERENCES locations(id),
  household_id uuid REFERENCES households(id),
  kind         text NOT NULL DEFAULT 'food',     -- food | ration | medical
  source       text NOT NULL DEFAULT 'form',     -- form | photo
  -- received -> needs_confirm -> confirmed -> needs_review -> approved | merged
  status       text NOT NULL DEFAULT 'received',
  typed        jsonb,                             -- fields typed by the volunteer
  fields       jsonb,                             -- cleaned fields (no CNIC)
  confidence   jsonb,
  extraction   jsonb,                             -- { "reason": "blank_photo" } when nothing could be read
  cnic_token   text,
  phone_token  text,
  photo_path   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE match_candidates (
  id           serial PRIMARY KEY,
  request_id   uuid NOT NULL REFERENCES requests(id),
  household_id uuid REFERENCES households(id),
  score        numeric NOT NULL,
  reasons      jsonb NOT NULL,
  cross_ngo    boolean NOT NULL DEFAULT false,
  other_ngo    text,
  decision     text
);

CREATE TABLE deliveries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    text UNIQUE NOT NULL,
  ngo_id       text NOT NULL,
  household_id uuid,
  location_id  int,
  kind         text NOT NULL DEFAULT 'food',
  at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE meal_logs (
  location_id int NOT NULL REFERENCES locations(id),
  day         date NOT NULL,
  cooked      int NOT NULL,
  served      int NOT NULL,
  leftover    int NOT NULL,
  PRIMARY KEY (location_id, day)
);

CREATE TABLE forecasts (
  location_id int NOT NULL REFERENCES locations(id),
  day         date NOT NULL,
  meals       int NOT NULL,
  method      text,
  explanation text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, day)
);

-- A correction never overwrites history: the old and new values are both kept here,
-- and the ledger records that a correction happened (without the personal data).
CREATE TABLE corrections (
  id         serial PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES requests(id),
  before     jsonb NOT NULL,
  after      jsonb NOT NULL,
  reason     text NOT NULL,
  by         text NOT NULL,
  at         timestamptz NOT NULL DEFAULT now()
);

-- A second organisation signs the root of all branch heads. If the operator later
-- rewrites a chain, the hash at a signed position changes and the signature no longer
-- matches. The witness's public key is NOT stored here: it is pinned in configuration.
CREATE TABLE witness_signatures (
  id        serial PRIMARY KEY,
  witness   text NOT NULL,
  root      text NOT NULL,
  heads     jsonb NOT NULL,           -- { "branch-1": { "n": 12, "hash": "..." }, ... }
  signature text NOT NULL,
  signed_at timestamptz NOT NULL DEFAULT now()
);
