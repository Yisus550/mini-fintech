-- ============================================
-- Migración inicial: esquema BD para Mini-Fintech
-- ============================================

-- 1. ENUM types
CREATE TYPE rol_enum AS ENUM ('USER', 'ADMIN', 'AUDITOR');
CREATE TYPE estado_tx_enum AS ENUM ('PENDING_2FA', 'COMPLETED', 'FAILED', 'EXPIRED', 'REVERSED');
CREATE TYPE tipo_cuenta_enum AS ENUM ('CHECKING', 'SAVINGS', 'SYSTEM');
CREATE TYPE entry_type_enum AS ENUM ('DEBIT', 'CREDIT');

-- 2. Tabla: users
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL CHECK (email = lower(email)),
  password_hash TEXT NOT NULL,
  rol rol_enum NOT NULL DEFAULT 'USER',
  totp_secret_enc TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT false,
  last_totp_step INTEGER,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until_utc TIMESTAMP,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at_utc TIMESTAMP NOT NULL DEFAULT now()
);

-- 3. Tabla: refresh_tokens
CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at_utc TIMESTAMP NOT NULL,
  revoked_at_utc TIMESTAMP,
  created_at_utc TIMESTAMP NOT NULL DEFAULT now()
);

-- 4. Tabla: accounts (with CHECK constraints)
CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  account_number CHAR(12) UNIQUE NOT NULL,
  tipo tipo_cuenta_enum NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
  currency TEXT NOT NULL CHECK (currency = 'MXN'),
  balance_cents BIGINT NOT NULL DEFAULT 0,
  held_cents BIGINT NOT NULL DEFAULT 0,
  created_at_utc TIMESTAMP NOT NULL DEFAULT now(),
  CONSTRAINT chk_account_balance CHECK (tipo = 'SYSTEM' OR balance_cents >= 0)
);

-- 5. Tabla: beneficiaries (partial unique index for owner+target active)
CREATE TABLE beneficiaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_account_id UUID REFERENCES accounts(id),
  alias TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  deleted_at_utc TIMESTAMP
);
CREATE UNIQUE INDEX uq_beneficiary_owner_target ON beneficiaries(owner_id, target_account_id) WHERE is_active = true AND deleted_at_utc IS NULL;

-- 6. Tabla: transactions
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type estado_tx_enum NOT NULL,
  status estado_tx_enum NOT NULL,
  source_account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  target_account_id UUID REFERENCES accounts(id) ON DELETE RESTRICT,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
  reversed_tx_id UUID UNIQUE,
  otp_attempts INTEGER NOT NULL DEFAULT 0,
  expires_at_utc TIMESTAMP,
  completed_at_utc TIMESTAMP,
  created_at_utc TIMESTAMP NOT NULL DEFAULT now(),
  CONSTRAINT chk_different_accounts CHECK (source_account_id != target_account_id)
);

-- 7. Tabla: ledger_entries (inmutable)
CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  entry_type entry_type_enum NOT NULL,
  amount_cents BIGINT NOT NULL,
  created_at_utc TIMESTAMP NOT NULL DEFAULT now(),
  CONSTRAINT chk_debit_negative CHECK (entry_type = 'DEBIT' AND amount_cents < 0),
  CONSTRAINT chk_credit_positive CHECK (entry_type = 'CREDIT' AND amount_cents > 0)
);

-- 8. Trigger: bloquea UPDATE en ledger_entries
CREATE OR REPLACE FUNCTION block_ledger_update() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ERROR: ledger_entries son inmutables. UPDATE no permitido.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER block_ledger_update_trigger
BEFORE UPDATE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION block_ledger_update();

-- 9. Trigger: bloquea DELETE en ledger_entries
CREATE OR REPLACE FUNCTION block_ledger_delete() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ERROR: ledger_entries son inmutables. DELETE no permitido.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER block_ledger_delete_trigger
BEFORE DELETE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION block_ledger_delete();

-- 10. Tabla: audit_logs (append-only)
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id),
  actor_role rol_enum NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  reason TEXT,
  ip INET NOT NULL,
  created_at_utc TIMESTAMP NOT NULL DEFAULT now()
);

-- 11. Trigger: bloquea UPDATE en audit_logs
CREATE OR REPLACE FUNCTION block_audit_update() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ERROR: audit_logs son append-only. UPDATE no permitido.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER block_audit_update_trigger
BEFORE UPDATE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION block_audit_update();

-- 12. Trigger: bloquea DELETE en audit_logs
CREATE OR REPLACE FUNCTION block_audit_delete() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'ERROR: audit_logs son append-only. DELETE no permitido.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER block_audit_delete_trigger
BEFORE DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION block_audit_delete();

-- 13. Tabla: idempotency_keys
CREATE TABLE idempotency_keys (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key UUID NOT NULL,
  request_hash CHAR(64) NOT NULL,
  response_status INTEGER NOT NULL,
  response_body JSONB,
  expires_at_utc TIMESTAMP NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- 14. Índices
CREATE INDEX idx_transactions_source ON transactions(source_account_id);
CREATE INDEX idx_transactions_target ON transactions(target_account_id);
CREATE INDEX idx_transactions_status ON transactions(status);
CREATE INDEX idx_ledger_entries_tx ON ledger_entries(transaction_id);
CREATE INDEX idx_ledger_entries_acct ON ledger_entries(account_id);
CREATE INDEX idx_audit_logs_actor ON audit_logs(actor_id);
CREATE INDEX idx_audit_logs_action ON audit_logs(action);
CREATE INDEX idx_audit_logs_created ON audit_logs(created_at_utc);

-- 15. Insertar cuenta sistema (SYSTEM)
-- Usamos un UUID fijo para la cuenta de liquidación del sistema
INSERT INTO accounts (id, owner_id, account_number, tipo, status, currency, balance_cents, held_cents, created_at_utc)
VALUES ('00000000-0000-0000-0000-000000000000', NULL, 'SYSTEM000000', 'SYSTEM', 'ACTIVE', 'MXN', 0, 0, now());

-- 16. Comentarios (se añadiran despues via psql interactivo si es necesario)
-- COMMENT ON TABLE ledger_entries IS 'Partida doble immutable: solo INSERT por ledger. UPDATE/DELETE bloqueados por triggers.';
-- COMMENT ON TABLE audit_logs IS 'Registro append-only: insercion sola. UPDATE/DELETE bloqueados por triggers.';
-- COMMENT ON COLUMN accounts.balance_cents 'Centimos. SYSTEM tipo exento de CHECK balance >= 0.';
-- COMMENT ON COLUMN transactions.amount_cents 'Siempre entero positivo (centimos).';