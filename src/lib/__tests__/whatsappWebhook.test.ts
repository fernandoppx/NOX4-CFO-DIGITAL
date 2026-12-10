import { describe, it, expect, vi } from 'vitest';
import {
  GREETING_REPLY,
  SECRET_HEADER,
  handleWhatsappWebhook,
  isGreeting,
  numberVariants,
  parseAllowedNumbers,
  senderNumber,
  normalizeEvent,
} from '../../../api/_lib/whatsappWebhook';
import { MemoryIdempotencyStore, SupabaseIdempotencyStore } from '../../../api/_lib/idempotency';
import { POST, GET } from '../../../api/webhooks/whatsapp';

const SECRET = 'segredo-de-teste-com-mais-de-24-caracteres';
const ALLOWED = '5512991234567';
const ENV = {
  EVOLUTION_API_URL: 'https://evolution.exemplo.test/',
  EVOLUTION_API_KEY: 'chave-evolution-teste',
  EVOLUTION_INSTANCE: 'NOX4-CFO',
  WHATSAPP_WEBHOOK_SECRET: SECRET,
  WHATSAPP_ALLOWED_NUMBERS: ALLOWED,
};

function payload(overrides: { key?: Record<string, unknown>; message?: unknown; event?: string; instance?: string } = {}) {
  return {
    event: overrides.event ?? 'messages.upsert',
    instance: overrides.instance ?? 'NOX4-CFO',
    data: {
      key: { remoteJid: `${ALLOWED}@s.whatsapp.net`, fromMe: false, id: 'MSGID-1', ...(overrides.key || {}) },
      pushName: 'Pessoa Teste',
      message: overrides.message ?? { conversation: 'Olá' },
      messageType: 'conversation',
    },
  };
}

function req(body: unknown, headers: Record<string, string> = { [SECRET_HEADER]: SECRET }, url = 'https://app.test/api/webhooks/whatsapp') {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function setup(fetchStatus = 201) {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ key: { id: 'OUT1' } }), { status: fetchStatus }));
  const logs: Record<string, unknown>[] = [];
  const store = new MemoryIdempotencyStore();
  const deps = { env: ENV, store, fetchImpl: fetchImpl as unknown as typeof fetch, log: (e: Record<string, unknown>) => logs.push(e) };
  return { fetchImpl, logs, store, deps };
}

describe('webhook WhatsApp — autenticação', () => {
  it('recusa sem segredo', async () => {
    const { deps, fetchImpl } = setup();
    const res = await handleWhatsappWebhook(req(payload(), {}), deps);
    expect(res.status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('recusa segredo errado', async () => {
    const { deps } = setup();
    const res = await handleWhatsappWebhook(req(payload(), { [SECRET_HEADER]: 'errado' }), deps);
    expect(res.status).toBe(401);
  });

  it('recusa tudo quando o segredo do servidor é fraco ou ausente', async () => {
    const { deps } = setup();
    const res = await handleWhatsappWebhook(req(payload(), { [SECRET_HEADER]: 'curto' }), {
      ...deps,
      env: { ...ENV, WHATSAPP_WEBHOOK_SECRET: 'curto' },
    });
    expect(res.status).toBe(401);
  });

  it('aceita Authorization: Bearer', async () => {
    const { deps } = setup();
    const res = await handleWhatsappWebhook(req(payload(), { authorization: `Bearer ${SECRET}` }), deps);
    expect(res.status).toBe(200);
  });

  it('só aceita ?token= quando habilitado', async () => {
    const { deps } = setup();
    const url = `https://app.test/api/webhooks/whatsapp?token=${SECRET}`;
    expect((await handleWhatsappWebhook(req(payload(), {}, url), deps)).status).toBe(401);
    const res = await handleWhatsappWebhook(req(payload({ key: { id: 'Q2' } }), {}, url), {
      ...deps,
      env: { ...ENV, WHATSAPP_WEBHOOK_ALLOW_QUERY_SECRET: 'true' },
    });
    expect(res.status).toBe(200);
  });
});

describe('webhook WhatsApp — resposta "Olá"', () => {
  it('responde com o texto exato pela Evolution', async () => {
    const { deps, fetchImpl } = setup();
    const res = await handleWhatsappWebhook(req(payload()), deps);
    expect(res.status).toBe(200);
    expect((await res.json()).replied).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://evolution.exemplo.test/message/sendText/NOX4-CFO');
    expect((init.headers as Record<string, string>).apikey).toBe('chave-evolution-teste');
    expect(JSON.parse(String(init.body))).toEqual({ number: ALLOWED, text: GREETING_REPLY });
  });

  it('aceita variações: "ola", "OLÁ!", texto estendido e mensagem temporária', async () => {
    expect(isGreeting('ola')).toBe(true);
    expect(isGreeting('  OLÁ! ')).toBe(true);
    expect(isGreeting('Olá, tudo bem?')).toBe(false);
    const { deps, fetchImpl } = setup();
    await handleWhatsappWebhook(req(payload({ key: { id: 'E1' }, message: { extendedTextMessage: { text: 'olá' } } })), deps);
    await handleWhatsappWebhook(req(payload({ key: { id: 'E2' }, message: { ephemeralMessage: { message: { conversation: 'Olá.' } } } })), deps);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('não responde a outras mensagens', async () => {
    const { deps, fetchImpl } = setup();
    const res = await handleWhatsappWebhook(req(payload({ message: { conversation: 'quanto gastei?' } })), deps);
    expect(res.status).toBe(200);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('webhook WhatsApp — filtros', () => {
  const cases: [string, Parameters<typeof payload>[0], string][] = [
    ['enviada pela própria instância', { key: { fromMe: true } }, 'enviada_pela_instancia'],
    ['grupo', { key: { remoteJid: '120363000000000000@g.us' } }, 'grupo'],
    ['status', { key: { remoteJid: 'status@broadcast' } }, 'status_ou_transmissao'],
    ['canal', { key: { remoteJid: '1203630000@newsletter' } }, 'status_ou_transmissao'],
    ['número não autorizado', { key: { remoteJid: '5511900000000@s.whatsapp.net' } }, 'numero_nao_autorizado'],
    ['LID sem número', { key: { remoteJid: '123456789@lid' } }, 'numero_indisponivel'],
  ];
  for (const [name, over, reason] of cases) {
    it(`ignora: ${name}`, async () => {
      const { deps, fetchImpl } = setup();
      const res = await handleWhatsappWebhook(req(payload(over)), deps);
      expect(res.status).toBe(200);
      expect((await res.json()).ignored).toContain(reason);
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  }

  it('ignora outros eventos e outra instância', async () => {
    const { deps, fetchImpl } = setup();
    expect((await (await handleWhatsappWebhook(req(payload({ event: 'connection.update' })), deps)).json()).ignored).toBe('evento_nao_suportado');
    expect((await (await handleWhatsappWebhook(req(payload({ instance: 'OUTRA' })), deps)).json()).ignored).toBe('instancia_diferente');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('LID com senderPn autorizado é respondido', async () => {
    const { deps, fetchImpl } = setup();
    await handleWhatsappWebhook(req(payload({ key: { remoteJid: '123@lid', senderPn: `${ALLOWED}@s.whatsapp.net` } })), deps);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('aceita o número sem o nono dígito', async () => {
    const { deps, fetchImpl } = setup();
    await handleWhatsappWebhook(req(payload({ key: { remoteJid: '551291234567@s.whatsapp.net' } })), deps);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('JSON inválido → 400', async () => {
    const { deps } = setup();
    expect((await handleWhatsappWebhook(req('{nao-e-json'), deps)).status).toBe(400);
  });
});

describe('webhook WhatsApp — idempotência e erros', () => {
  it('evento duplicado não responde duas vezes', async () => {
    const { deps, fetchImpl } = setup();
    await handleWhatsappWebhook(req(payload()), deps);
    const res = await handleWhatsappWebhook(req(payload()), deps);
    expect((await res.json()).ignored).toContain('duplicada');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('falha no envio → 502 e libera para nova tentativa', async () => {
    const { deps, fetchImpl, logs } = setup(500);
    const res = await handleWhatsappWebhook(req(payload()), deps);
    expect(res.status).toBe(502);
    fetchImpl.mockImplementation(async () => new Response('{}', { status: 201 }));
    const retry = await handleWhatsappWebhook(req(payload()), deps);
    expect((await retry.json()).replied).toBe(1);
    expect(logs.some((l) => l.action === 'reply_failed')).toBe(true);
  });

  it('configuração ausente → 500 sem expor valores', async () => {
    const { deps, logs } = setup();
    const res = await handleWhatsappWebhook(req(payload()), { ...deps, env: { ...ENV, EVOLUTION_API_KEY: '' } });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('chave');
    expect(JSON.stringify(logs)).toContain('EVOLUTION_API_KEY');
  });

  it('logs não contêm número, conteúdo, nome, segredo nem chave', async () => {
    const { deps, logs } = setup(500);
    await handleWhatsappWebhook(req(payload()), deps);
    await handleWhatsappWebhook(req(payload({ key: { id: 'X2', remoteJid: '5511900000000@s.whatsapp.net' } })), deps);
    await handleWhatsappWebhook(req(payload(), { [SECRET_HEADER]: 'errado' }), deps);
    const text = JSON.stringify(logs);
    for (const forbidden of [ALLOWED, '5511900000000', '91234567', 'Olá', 'Pessoa Teste', SECRET, 'chave-evolution-teste', 'MSGID-1']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('store Supabase: 201 → novo, 409 → duplicado', async () => {
    const statuses = [201, 409];
    const f = vi.fn(async () => new Response(null, { status: statuses.shift() }));
    const store = new SupabaseIdempotencyStore('https://x.supabase.co', 'service', f as unknown as typeof fetch);
    expect(await store.claim('a')).toBe(true);
    expect(await store.claim('a')).toBe(false);
    const [url] = f.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://x.supabase.co/rest/v1/whatsapp_mensagens_processadas');
  });
});

describe('utilitários e rota', () => {
  it('normaliza eventos e números', () => {
    expect(normalizeEvent('messages.upsert')).toBe('MESSAGES_UPSERT');
    expect(numberVariants('+55 (12) 99123-4567')).toEqual(['5512991234567', '551291234567']);
    expect(parseAllowedNumbers('5512991234567, 5511988887777').has('551188887777')).toBe(true);
    expect(senderNumber({ remoteJid: '5512991234567@s.whatsapp.net' })).toBe('5512991234567');
  });

  it('GET → 405; POST sem segredo → 401', async () => {
    expect(GET().status).toBe(405);
    const prev = process.env.WHATSAPP_WEBHOOK_SECRET;
    process.env.WHATSAPP_WEBHOOK_SECRET = SECRET;
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await POST(req(payload(), {}))).status).toBe(401);
    spy.mockRestore();
    process.env.WHATSAPP_WEBHOOK_SECRET = prev;
  });
});
