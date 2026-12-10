// Idempotência do webhook do WhatsApp: garante que a mesma mensagem não seja
// respondida duas vezes, mesmo se a Evolution reenviar o evento ou se a Vercel
// rodar a função em instâncias diferentes.
//
// Usa a tabela public.whatsapp_mensagens_processadas (migração 20261210120000)
// pela API REST do Supabase, com a chave de serviço SÓ no servidor:
//   SUPABASE_URL               (ou VITE_SUPABASE_URL, que já existe no projeto)
//   SUPABASE_SERVICE_ROLE_KEY  (nunca com prefixo VITE_)
// Sem essas variáveis, cai para memória (vale só dentro da mesma instância da função).

export interface IdempotencyStore {
  /** true = primeira vez (pode processar); false = já processada. */
  claim(key: string): Promise<boolean>;
  /** Libera a chave quando o processamento falhou, para a Evolution poder reenviar. */
  release(key: string): Promise<void>;
  readonly kind: 'supabase' | 'memory';
}

const TABLE = 'whatsapp_mensagens_processadas';

export class MemoryIdempotencyStore implements IdempotencyStore {
  readonly kind = 'memory' as const;
  private seen = new Map<string, number>();
  constructor(private maxEntries = 5000) {}
  async claim(key: string) {
    if (this.seen.has(key)) return false;
    this.seen.set(key, Date.now());
    if (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }
  async release(key: string) {
    this.seen.delete(key);
  }
}

export class SupabaseIdempotencyStore implements IdempotencyStore {
  readonly kind = 'supabase' as const;
  constructor(
    private url: string,
    private serviceKey: string,
    private fetchImpl: typeof fetch = fetch
  ) {}

  private headers(extra: Record<string, string> = {}) {
    return {
      apikey: this.serviceKey,
      Authorization: `Bearer ${this.serviceKey}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  async claim(key: string) {
    const response = await this.fetchImpl(`${this.url}/rest/v1/${TABLE}`, {
      method: 'POST',
      headers: this.headers({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ id: key }),
    });
    if (response.status === 201 || response.status === 204) return true;
    if (response.status === 409) return false; // chave primária repetida = já processada
    throw new Error(`Falha ao registrar idempotência (HTTP ${response.status})`);
  }

  async release(key: string) {
    try {
      await this.fetchImpl(`${this.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers: this.headers(),
      });
    } catch {
      // melhor esforço
    }
  }
}

let memorySingleton: MemoryIdempotencyStore | null = null;

export function createIdempotencyStore(env: Record<string, string | undefined> = process.env): IdempotencyStore {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (url && serviceKey) return new SupabaseIdempotencyStore(url, serviceKey);
  memorySingleton ||= new MemoryIdempotencyStore();
  return memorySingleton;
}
