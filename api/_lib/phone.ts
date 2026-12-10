// Números de WhatsApp: só dígitos, com DDI.
//
// No Brasil o WhatsApp às vezes identifica o celular sem o 9 extra
// (55 + DDD + 8 dígitos). Para comparar e guardar sempre do mesmo jeito,
// o formato canônico de celular brasileiro tem o 9: 55 + DDD + 9 + 8 dígitos.

import { createHash } from 'node:crypto';

export const onlyDigits = (value: string) => String(value || '').replace(/\D/g, '');

/** Todas as formas equivalentes do número (com e sem o 9º dígito, no Brasil). */
export function numberVariants(raw: string): string[] {
  const n = onlyDigits(raw);
  if (!n) return [];
  const variants = new Set([n]);
  if (n.startsWith('55') && n.length === 13 && n[4] === '9') variants.add(n.slice(0, 4) + n.slice(5));
  if (n.startsWith('55') && n.length === 12) variants.add(n.slice(0, 4) + '9' + n.slice(4));
  return [...variants];
}

/**
 * Forma canônica para gravar e buscar vínculos.
 * Celular BR de 8 dígitos (começa com 6–9) ganha o 9; fixo (2–5) fica como está.
 */
export function canonicalNumber(raw: string): string {
  const n = onlyDigits(raw);
  if (n.startsWith('55') && n.length === 12 && /[6-9]/.test(n[4])) {
    return n.slice(0, 4) + '9' + n.slice(4);
  }
  return n;
}

/** Hash do número para limites e logs (nunca o número em si). */
export function numberHash(raw: string): string {
  return createHash('sha256').update(`nox4-wa:${canonicalNumber(raw)}`).digest('hex');
}
