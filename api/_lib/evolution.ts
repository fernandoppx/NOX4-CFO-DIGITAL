// Serviço de comunicação com a Evolution API 2.x (REST).
// Roda só no servidor (Vercel Functions). Nunca importar no front-end.
//
// Variáveis de ambiente (Vercel > Settings > Environment Variables):
//   EVOLUTION_API_URL   URL base da Evolution (ex.: https://evolution-xxxx.up.railway.app)
//   EVOLUTION_API_KEY   chave da API (enviada no header "apikey")
//   EVOLUTION_INSTANCE  nome da instância (ex.: NOX4-CFO)

export interface EvolutionConfig {
  apiUrl: string;
  apiKey: string;
  instance: string;
}

export class EvolutionConfigError extends Error {
  constructor(missing: string[]) {
    super(`Configuração da Evolution incompleta: ${missing.join(', ')}`);
    this.name = 'EvolutionConfigError';
  }
}

export class EvolutionApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'EvolutionApiError';
    this.status = status;
  }
}

/** Lê a configuração das variáveis de ambiente. Lança erro listando só os NOMES que faltam. */
export function getEvolutionConfig(env: Record<string, string | undefined> = process.env): EvolutionConfig {
  const apiUrl = (env.EVOLUTION_API_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (env.EVOLUTION_API_KEY || '').trim();
  const instance = (env.EVOLUTION_INSTANCE || '').trim();
  const missing = [
    !apiUrl && 'EVOLUTION_API_URL',
    !apiKey && 'EVOLUTION_API_KEY',
    !instance && 'EVOLUTION_INSTANCE',
  ].filter(Boolean) as string[];
  if (missing.length) throw new EvolutionConfigError(missing);
  return { apiUrl, apiKey, instance };
}

/**
 * Envia uma mensagem de texto pela instância configurada.
 * Evolution API v2: POST {url}/message/sendText/{instance}  body { number, text }  header apikey.
 * O erro devolvido nunca inclui a chave, o número ou o texto.
 */
export async function sendTextMessage(
  config: EvolutionConfig,
  number: string,
  text: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<{ messageId: string | null }> {
  const fetchImpl = options.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  try {
    const response = await fetchImpl(
      `${config.apiUrl}/message/sendText/${encodeURIComponent(config.instance)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: config.apiKey },
        body: JSON.stringify({ number, text }),
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      throw new EvolutionApiError(response.status, `Evolution respondeu HTTP ${response.status} ao enviar mensagem`);
    }
    let data: any = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { messageId: typeof data?.key?.id === 'string' ? data.key.id : null };
  } catch (error: any) {
    if (error instanceof EvolutionApiError) throw error;
    if (error?.name === 'AbortError') throw new EvolutionApiError(504, 'Tempo esgotado ao chamar a Evolution');
    throw new EvolutionApiError(502, 'Falha de rede ao chamar a Evolution');
  } finally {
    clearTimeout(timer);
  }
}

export interface EvolutionMedia {
  base64: string;
  mimeType: string;
  fileName: string | null;
}

/**
 * Baixa a mídia de uma mensagem recebida, sob demanda (sem ligar Base64 no webhook).
 * Evolution API v2: POST {url}/chat/getBase64FromMediaMessage/{instance}
 * body { message: { key, message }, convertToMp4: false }  →  { base64, mimetype, fileName, ... }.
 * Mandamos a mensagem completa do webhook (key + message) para a Evolution conseguir
 * baixar mesmo sem guardar mensagens no banco dela.
 */
export async function getMediaBase64(
  config: EvolutionConfig,
  webhookItem: { key: any; message: any },
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<EvolutionMedia> {
  const fetchImpl = options.fetchImpl || fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20000);
  try {
    const response = await fetchImpl(
      `${config.apiUrl}/chat/getBase64FromMediaMessage/${encodeURIComponent(config.instance)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: config.apiKey },
        body: JSON.stringify({ message: { key: webhookItem.key, message: webhookItem.message }, convertToMp4: false }),
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      throw new EvolutionApiError(response.status, `Evolution respondeu HTTP ${response.status} ao baixar mídia`);
    }
    const data: any = await response.json().catch(() => null);
    const raw = String(data?.base64 || data?.data || '');
    const base64 = raw.includes(',') && raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
    if (!base64) throw new EvolutionApiError(502, 'Evolution não devolveu o conteúdo da mídia');
    return {
      base64,
      mimeType: String(data?.mimetype || data?.mimeType || '').split(';')[0].trim().toLowerCase(),
      fileName: typeof data?.fileName === 'string' ? data.fileName : null,
    };
  } catch (error: any) {
    if (error instanceof EvolutionApiError) throw error;
    if (error?.name === 'AbortError') throw new EvolutionApiError(504, 'Tempo esgotado ao baixar mídia');
    throw new EvolutionApiError(502, 'Falha de rede ao baixar mídia');
  } finally {
    clearTimeout(timer);
  }
}
