/**
 * Leitura paginada do Supabase.
 *
 * O PostgREST devolve no máximo 1.000 linhas por consulta (padrão do Supabase).
 * Empresas com mais lançamentos que isso viam totais menores no app. Esta função
 * busca página a página (range) até acabar, sempre com a mesma ordenação.
 */
export interface PageResult<T> {
  data: T[] | null;
  error: any;
}

export async function fetchAllRows<T>(
  makeQuery: (from: number, to: number) => PromiseLike<PageResult<T>>,
  options: { pageSize?: number; maxRows?: number } = {}
): Promise<PageResult<T>> {
  const pageSize = options.pageSize ?? 1000;
  const maxRows = options.maxRows ?? 200000;
  const rows: T[] = [];
  for (let from = 0; from < maxRows; from += pageSize) {
    const { data, error } = await makeQuery(from, from + pageSize - 1);
    // Em erro, não devolve parcial: um total incompleto seria pior que nenhum.
    if (error) return { data: null, error };
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return { data: rows, error: null };
}
