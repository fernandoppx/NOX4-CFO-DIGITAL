-- =====================================================================
-- NOX4 CFO Digital — WhatsApp: alerta diário de contas a pagar
-- 2026-12-16
--
-- Todo dia (8h de Brasília, Vercel Cron) o NOX4 manda para cada número
-- vinculado (Proprietário/Financeiro) as contas atrasadas, as que vencem hoje
-- e as dos próximos 3 dias. O usuário responde com os números das que já
-- pagou e o NOX4 dá baixa nelas.
--
-- Acesso só pela chave de serviço (Vercel Functions).
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

-- Preferência por número: "parar alertas" / "ativar alertas" no WhatsApp.
alter table public.whatsapp_vinculos
  add column if not exists alertas_contas boolean not null default true;

-- Alerta enviado: guarda a lista numerada para a resposta "1 3" dar baixa
-- exatamente nas contas mostradas, sem depender da ordem atual do banco.
create table if not exists public.whatsapp_alertas_contas (
  id uuid primary key default gen_random_uuid(),
  vinculo_id uuid not null references public.whatsapp_vinculos(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dia date not null,
  -- [{ "n": 1, "expense_id": "...", "valor": 120.00, "vencimento": "2026-12-10" }]
  itens jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '36 hours'
);

comment on table public.whatsapp_alertas_contas is
  'Alertas diários de contas a pagar enviados pelo WhatsApp (lista numerada para baixa por resposta). Expira em 36 h.';

create unique index if not exists whatsapp_alertas_contas_dia_uidx
  on public.whatsapp_alertas_contas (vinculo_id, dia);
create index if not exists whatsapp_alertas_contas_vinculo_idx
  on public.whatsapp_alertas_contas (vinculo_id, created_at desc);

alter table public.whatsapp_alertas_contas enable row level security;
revoke all on public.whatsapp_alertas_contas from anon, authenticated;
grant all on public.whatsapp_alertas_contas to service_role;

-- A baixa pela resposta ao alerta atualiza a despesa (status, data de pagamento).
grant select, update on public.expenses to service_role;
