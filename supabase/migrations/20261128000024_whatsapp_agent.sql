-- Autonomous AI agent over WhatsApp Cloud API (Meta):
-- 1) whatsapp_links: maps each user to their authorized WhatsApp phone (E.164 digits),
--    tracks opt-in for proactive messages (briefings & alerts) and the last inbound
--    timestamp (used to know whether the free 24-hour Meta service window is open).
-- 2) whatsapp_inbound_log: idempotency table keyed by Meta's wamid so webhook retries
--    never trigger duplicate tool actions (e.g. logging an expense twice).

create table if not exists public.whatsapp_links (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  phone_e164 text not null unique
    check (phone_e164 ~ '^[0-9]{8,15}$'),
  enabled boolean not null default true,
  proactive_enabled boolean not null default true,
  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists whatsapp_links_phone_enabled_idx
  on public.whatsapp_links (phone_e164)
  where enabled = true;

alter table public.whatsapp_links enable row level security;

drop policy if exists own on public.whatsapp_links;
create policy own on public.whatsapp_links
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create table if not exists public.whatsapp_inbound_log (
  wamid text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  received_at timestamptz not null default now()
);

create index if not exists whatsapp_inbound_log_received_idx
  on public.whatsapp_inbound_log (received_at);

alter table public.whatsapp_inbound_log enable row level security;

drop policy if exists own_read on public.whatsapp_inbound_log;
create policy own_read on public.whatsapp_inbound_log
  for select
  using (auth.uid() = user_id);
