// Vercel Function: POST /api/webhooks/whatsapp
// Recebe os eventos da Evolution API (instância do NOX4 CFO) — etapa 1 (protótipo).
// Configuração e variáveis: docs/whatsapp-evolution.md
//
// Usa o formato Web padrão (Request → Response) das Vercel Functions em Node.js.

import { handleWhatsappWebhook } from '../_lib/whatsappWebhook.js';

export async function POST(request: Request): Promise<Response> {
  return handleWhatsappWebhook(request);
}

const methodNotAllowed = () =>
  new Response(JSON.stringify({ error: 'method_not_allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json', Allow: 'POST' },
  });

export function GET(): Response {
  return methodNotAllowed();
}

export function PUT(): Response {
  return methodNotAllowed();
}

export function DELETE(): Response {
  return methodNotAllowed();
}

export function PATCH(): Response {
  return methodNotAllowed();
}
