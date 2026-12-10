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
