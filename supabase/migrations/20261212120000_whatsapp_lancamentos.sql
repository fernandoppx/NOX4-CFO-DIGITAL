-- =====================================================================
-- NOX4 CFO Digital — WhatsApp, etapa 2B
-- 2026-12-12
--
-- Lançamentos pelo WhatsApp com confirmação: o comprovante (imagem/PDF) ou o
-- texto ("paguei 120 de luz ontem") vira uma PRÉVIA guardada aqui. Só depois
-- de o usuário responder "sim" o servidor grava em expenses/revenues, com as
-- mesmas regras do Assistente de Lançamentos do app.
--
-- Acesso só pela chave de serviço (Vercel Function /api/webhooks/whatsapp).
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

create table if not exists public.whatsapp_lancamentos_pendentes (
  id uuid primary key default gen_random_uuid(),
  vinculo_id uuid not null references public.whatsapp_vinculos(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  origem text not null check (origem in ('comprovante', 'texto')),
  -- Prévia no formato AssistantProposedEntry do app (lista; o texto pode gerar parcelas).
  entradas jsonb not null,
  -- Caminho do comprovante no bucket privado assistente-anexos (quando houver).
  anexo_path text,
  status text not null default 'pendente'
    check (status in ('pendente', 'processando', 'confirmado', 'cancelado', 'expirado', 'falhou')),
  lancamentos jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  resolved_at timestamptz
);

comment on table public.whatsapp_lancamentos_pendentes is
  'Prévias de lançamento do WhatsApp aguardando "sim"/"não". Um pendente por vínculo; expira em 30 min.';

create index if not exists whatsapp_pendentes_vinculo_idx
  on public.whatsapp_lancamentos_pendentes (vinculo_id, created_at desc);
create unique index if not exists whatsapp_pendentes_um_por_vinculo_uidx
  on public.whatsapp_lancamentos_pendentes (vinculo_id) where status in ('pendente', 'processando');

alter table public.whatsapp_lancamentos_pendentes enable row level security;
revoke all on public.whatsapp_lancamentos_pendentes from anon, authenticated;
grant all on public.whatsapp_lancamentos_pendentes to service_role;
