-- Deploy order: run this migration BEFORE deploying the code that writes
-- currency / original_amount / fx_rate on transfers (PR #1). The app and the
-- MCP insert those columns; against a database without them the insert fails.
--
-- This migration does NOT fix old rows: transfers in a foreign currency that
-- were stored as BRL keep currency = 'BRL' and their old (misconverted)
-- amounts. Fixing them needs a data correction with access to production
-- (compare each transfer with the bank statement) — do not backfill by
-- guessing from the BRL amount and today's rate.
--
-- Transfers in a foreign currency keep the amount moved and the rate, like
-- transactions already do (20261119000014_currencies.sql). Without these
-- columns a EUR 100 transfer between euro accounts was stored as BRL 100
-- and read back as EUR 16.47.
alter table transfers
  add column if not exists currency text not null default 'BRL',
  add column if not exists original_amount numeric(14,2),
  add column if not exists fx_rate numeric(14,6);

-- A foreign transfer must carry its rate, so balances never fall back to
-- today's rate (or to zero) for it.
alter table transfers
  add constraint transfers_foreign_has_rate
  check (currency = 'BRL' or (original_amount is not null and fx_rate is not null and fx_rate > 0));
