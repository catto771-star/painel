-- Interactive 1-tap approval actions sent by the autonomous WhatsApp sentinel/agent.
-- Schema only: no personal data is seeded.

create table if not exists public.whatsapp_pending_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  action_type text not null
    check (action_type in ('reschedule_overdue_today', 'log_water_300')),
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending'
    check (status in ('pending', 'executed', 'dismissed')),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now()
);

create index if not exists whatsapp_pending_actions_user_status_idx
  on public.whatsapp_pending_actions (user_id, status, expires_at);

alter table public.whatsapp_pending_actions enable row level security;

drop policy if exists own on public.whatsapp_pending_actions;
create policy own on public.whatsapp_pending_actions
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
