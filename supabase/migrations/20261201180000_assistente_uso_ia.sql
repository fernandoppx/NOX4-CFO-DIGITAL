-- Consumo de IA do Assistente de Lançamentos (tokens e custo estimado por chamada).
-- Gravado e lido só pela Edge Function "assistant" com a chave de serviço;
-- o front recebe apenas o resumo pela rota /assistant/usage-summary.

create table if not exists public.assistente_uso_ia (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid,
  rota text not null,
  provedor text not null check (provedor in ('claude', 'gemini')),
  modelo text not null,
  tokens_entrada integer not null default 0,
  tokens_saida integer not null default 0,
  custo_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists assistente_uso_ia_created_idx on public.assistente_uso_ia (created_at);
create index if not exists assistente_uso_ia_org_idx on public.assistente_uso_ia (organization_id, created_at);

-- RLS ligado e sem políticas: nenhum usuário acessa direto, só a chave de serviço.
alter table public.assistente_uso_ia enable row level security;
revoke all on public.assistente_uso_ia from anon, authenticated;

-- Resumo do ciclo de crédito. O custo total é global (o crédito da API é um só);
-- custo_usd_empresa é só da empresa ativa.
create or replace function public.assistente_uso_resumo(p_inicio timestamptz, p_organization_id uuid)
returns table (
  custo_usd numeric,
  tokens_entrada bigint,
  tokens_saida bigint,
  pedidos bigint,
  pedidos_claude bigint,
  pedidos_gemini bigint,
  custo_usd_empresa numeric
)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(sum(u.custo_usd), 0),
    coalesce(sum(u.tokens_entrada), 0)::bigint,
    coalesce(sum(u.tokens_saida), 0)::bigint,
    count(*)::bigint,
    count(*) filter (where u.provedor = 'claude')::bigint,
    count(*) filter (where u.provedor = 'gemini')::bigint,
    coalesce(sum(u.custo_usd) filter (where u.organization_id = p_organization_id), 0)
  from public.assistente_uso_ia u
  where u.created_at >= p_inicio;
$$;

revoke all on function public.assistente_uso_resumo(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.assistente_uso_resumo(timestamptz, uuid) to service_role;
grant all on public.assistente_uso_ia to service_role;
