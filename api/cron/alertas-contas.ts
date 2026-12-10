// Vercel Cron: GET /api/cron/alertas-contas — todo dia às 8h (Brasília) = 11h UTC.
// A Vercel envia "Authorization: Bearer <CRON_SECRET>". Sem CRON_SECRET configurado,
// a rota recusa tudo (401). Detalhes: docs/whatsapp-alertas-contas.md

import { timingSafeEqual } from 'node:crypto';
import { getEvolutionConfig, sendTextMessage } from '../_lib/evolution.js';
import { createWhatsappRepo } from '../_lib/whatsappRepo.js';
import { runBillAlerts } from '../_lib/billAlerts.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function authorized(request: Request, env: Record<string, string | undefined>): boolean {
  const secret = (env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const given = Buffer.from(String(request.headers.get('authorization') || ''));
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function handleBillAlertsCron(request: Request, env: Record<string, string | undefined> = process.env): Promise<Response> {
  if (!authorized(request, env)) return json(401, { error: 'unauthorized' });
  const log = (entry: Record<string, unknown>) => console.log(JSON.stringify({ scope: 'cron-alertas-contas', ...entry }));
  if (env.WHATSAPP_ALERTAS_DESLIGADOS === 'true') {
    log({ level: 'info', action: 'disabled_by_env' });
    return json(200, { ok: true, disabled: true });
  }
  const repo = createWhatsappRepo(env);
  if (!repo) return json(500, { error: 'repo_not_configured' });
  let config;
  try {
    config = getEvolutionConfig(env);
  } catch {
    return json(500, { error: 'evolution_not_configured' });
  }
  const summary = await runBillAlerts({
    repo,
    log,
    send: async (number, text) => {
      await sendTextMessage(config, number, text);
    },
  });
  log({ level: 'info', action: 'run_finished', ...summary });
  return json(200, { ok: true, ...summary });
}

export function GET(request: Request): Promise<Response> {
  return handleBillAlertsCron(request);
}
