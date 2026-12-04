-- Chaves de API dedicadas para o Servidor MCP do Painel (conector para Meta Muse / agentes externos).
-- Apenas o hash SHA-256 da chave é armazenado no banco; a chave em texto puro só é exibida no momento da criação.

create table if not exists public.mcp_api_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  label text not null default 'Meta Muse',
  key_prefix text not null,
  key_hash text not null unique,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mcp_api_keys_user_idx on public.mcp_api_keys (user_id, created_at desc);

alter table public.mcp_api_keys enable row level security;

drop policy if exists own on public.mcp_api_keys;
create policy own on public.mcp_api_keys
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
