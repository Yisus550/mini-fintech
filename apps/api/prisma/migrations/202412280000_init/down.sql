-- Downgrade: drop everything in reverse order

DROP TRIGGER IF EXISTS block_audit_delete_trigger ON audit_logs;
DROP TRIGGER IF EXISTS block_audit_update_trigger ON audit_logs;
DROP TRIGGER IF EXISTS block_ledger_delete_trigger ON ledger_entries;
DROP TRIGGER IF EXISTS block_ledger_update_trigger ON ledger_entries;

DROP FUNCTION IF EXISTS block_audit_delete() CASCADE;
DROP FUNCTION IF EXISTS block_audit_update() CASCADE;
DROP FUNCTION IF EXISTS block_ledger_delete() CASCADE;
DROP FUNCTION IF EXISTS block_ledger_update() CASCADE;

DROP INDEX IF EXISTS uq_beneficiary_owner_target;
DROP INDEX IF EXISTS idx_audit_logs_created;
DROP INDEX IF EXISTS idx_audit_logs_action;
DROP INDEX IF EXISTS idx_audit_logs_actor;
DROP INDEX IF EXISTS idx_ledger_entries_acct;
DROP INDEX IF EXISTS idx_ledger_entries_tx;
DROP INDEX IF EXISTS idx_transactions_status;
DROP INDEX IF EXISTS idx_transactions_target;
DROP INDEX IF EXISTS idx_transactions_source;

DROP TABLE IF EXISTS idempotency_keys CASCADE;
DROP TABLE IF EXISTS audit_logs CASCADE;
DROP TABLE IF EXISTS ledger_entries CASCADE;
DROP TABLE IF EXISTS transactions CASCADE;
DROP TABLE IF EXISTS beneficiaries CASCADE;
DROP TABLE IF EXISTS accounts CASCADE;
DROP TABLE IF EXISTS refresh_tokens CASCADE;
DROP TABLE IF EXISTS users CASCADE;

DROP TYPE IF EXISTS entry_type_enum CASCADE;
DROP TYPE IF EXISTS tipo_cuenta_enum CASCADE;
DROP TYPE IF EXISTS estado_tx_enum CASCADE;
DROP TYPE IF EXISTS rol_enum CASCADE;