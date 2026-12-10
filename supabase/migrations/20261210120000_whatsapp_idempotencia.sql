-- =====================================================================
-- NOX4 CFO Digital — WhatsApp (Evolution API), etapa 1
-- 2026-12-10
--
-- Estrutura mínima para idempotência do webhook: guarda só o id da mensagem
-- já respondida (instância:id), para não responder duas vezes quando a
-- Evolution reenviar o evento. Não guarda número, nome nem conteúdo.
--
-- Acesso só pela chave de serviço (Vercel Function /api/webhooks/whatsapp).
-- Rode no Supabase: SQL Editor > New query > colar > Run. Pode rodar mais de uma vez.
-- =====================================================================

create table if not exists public.whatsapp_mensagens_processadas (
  id text primary key,
  created_at timestamptz not null default now()
);

comment on table public.whatsapp_mensagens_processadas is
  'Idempotência do webhook do WhatsApp: ids (instância:id da mensagem) já processados. Sem dados pessoais.';

create index if not exists whatsapp_mensagens_processadas_created_idx
  on public.whatsapp_mensagens_processadas (created_at);

-- RLS ligado e sem políticas: anon e authenticated não leem nem gravam.
alter table public.whatsapp_mensagens_processadas enable row level security;
revoke all on public.whatsapp_mensagens_processadas from anon, authenticated;
grant all on public.whatsapp_mensagens_processadas to service_role;
