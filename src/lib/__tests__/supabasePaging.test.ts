import { describe, it, expect, vi } from 'vitest';
import { fetchAllRows } from '../supabasePaging';

const table = Array.from({ length: 2345 }, (_, i) => ({ id: i }));
const fake = vi.fn(async (from: number, to: number) => ({ data: table.slice(from, to + 1), error: null }));

describe('fetchAllRows', () => {
  it('busca todas as páginas (mais de 1.000 linhas)', async () => {
    const r = await fetchAllRows(fake);
    expect(r.data).toHaveLength(2345);
    expect(fake).toHaveBeenCalledTimes(3);
    expect(fake.mock.calls.map((c) => c[0])).toEqual([0, 1000, 2000]);
  });

  it('para quando a página vem incompleta (exatamente 1.000 faz uma consulta a mais)', async () => {
    const exact = vi.fn(async (from: number, to: number) => ({ data: table.slice(0, 1000).slice(from, to + 1), error: null }));
    const r = await fetchAllRows(exact);
    expect(r.data).toHaveLength(1000);
    expect(exact).toHaveBeenCalledTimes(2);
  });

  it('em erro não devolve dados parciais', async () => {
    let n = 0;
    const r = await fetchAllRows(async (from, to) => (++n === 2 ? { data: null, error: { message: 'x' } } : { data: table.slice(from, to + 1), error: null }));
    expect(r.data).toBeNull();
    expect(r.error).toEqual({ message: 'x' });
  });
});
