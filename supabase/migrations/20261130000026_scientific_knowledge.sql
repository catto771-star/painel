-- Scientific Knowledge Base for Training & Nutrition (with draft/approved gate).
-- The AI only consults `status = 'aprovado'` entries when designing workouts or diets.

create table if not exists public.scientific_knowledge (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  domain text not null default 'treino'
    check (domain in ('treino', 'nutricao', 'suplementacao', 'recuperacao')),
  title text not null,
  summary text not null,
  practical_rule text not null,
  source_ref text not null default '',
  source_url text,
  tags text[] not null default '{}',
  status text not null default 'rascunho'
    check (status in ('rascunho', 'aprovado', 'arquivado')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists scientific_knowledge_user_status_idx
  on public.scientific_knowledge (user_id, status, domain);

alter table public.scientific_knowledge enable row level security;

drop policy if exists own on public.scientific_knowledge;
create policy own on public.scientific_knowledge
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
