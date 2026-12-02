// Gera supabase/functions/assistant/index.ts — um único arquivo TypeScript que o
// Deno (Edge Functions do Supabase) executa direto, sem etapa de bundle.
// Junta, nesta ordem: tipos, utilitários do assistente, serviço de IA e o roteador
// HTTP (supabase/functions-src/assistant.ts). Uso: npm run build:assistant-fn
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

export function stripImports(src) {
  // Remove declarações `import ... from '...';` (inclusive multilinha) do topo dos arquivos.
  return src.replace(/^import\s[\s\S]*?\sfrom\s+['"][^'"]+['"];?[ \t]*\r?\n/gm, '');
}

export function extractFunction(src, name) {
  const start = src.indexOf(`export function ${name}(`);
  if (start < 0) throw new Error(`Função ${name} não encontrada`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`Função ${name} incompleta`);
}

export function buildAssistantFunction({ types, financialEngine, assistantUtils, assistantService, entry }) {
  const header = [
    '// @ts-nocheck',
    '// ARQUIVO GERADO — não edite à mão. Regere com: npm run build:assistant-fn',
    '// Fontes: src/types/index.ts, src/lib/assistantUtils.ts, src/server/assistantService.ts',
    '//         e supabase/functions-src/assistant.ts',
    "import { GoogleGenAI, Type } from 'npm:@google/genai@2.4.0';",
    "import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';",
    "import { AsyncLocalStorage } from 'node:async_hooks';",
    '',
  ].join('\n');
  return [
    header,
    '// ---- src/types/index.ts ----',
    stripImports(types),
    '// ---- src/lib/financialEngine.ts (normalizeTransactionStatus) ----',
    extractFunction(financialEngine, 'normalizeTransactionStatus'),
    '',
    '// ---- src/lib/assistantUtils.ts ----',
    stripImports(assistantUtils),
    '// ---- src/server/assistantService.ts ----',
    stripImports(assistantService),
    '// ---- supabase/functions-src/assistant.ts ----',
    stripImports(entry),
  ].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const read = (p) => readFileSync(p, 'utf8');
  const out = buildAssistantFunction({
    types: read('src/types/index.ts'),
    financialEngine: read('src/lib/financialEngine.ts'),
    assistantUtils: read('src/lib/assistantUtils.ts'),
    assistantService: read('src/server/assistantService.ts'),
    entry: read('supabase/functions-src/assistant.ts'),
  });
  mkdirSync('supabase/functions/assistant', { recursive: true });
  writeFileSync('supabase/functions/assistant/index.ts', out);
  console.log(`OK: supabase/functions/assistant/index.ts (${Math.round(out.length / 1024)} KB)`);
}
