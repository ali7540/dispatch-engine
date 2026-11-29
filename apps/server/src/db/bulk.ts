// Batched multi-row INSERT with bound parameters (used by seeds and the simulator).
// Table and column names are hard-coded by callers — never pass user input as identifiers.
import type { Queryable } from './pool.ts';

const IDENT = /^[a-z_][a-z0-9_]*$/;

export async function insertMany(
  db: Queryable,
  table: string,
  columns: string[],
  rows: unknown[][],
  opts: { onConflict?: string; batchSize?: number } = {},
): Promise<void> {
  if (!IDENT.test(table) || !columns.every((c) => IDENT.test(c))) throw new Error('insertMany: invalid identifier');
  const batchSize = opts.batchSize ?? Math.floor(60_000 / columns.length); // stay under 65,535 params
  for (let start = 0; start < rows.length; start += batchSize) {
    const batch = rows.slice(start, start + batchSize);
    const params: unknown[] = [];
    const tuples = batch.map((row) => {
      const ph = row.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      return `(${ph.join(', ')})`;
    });
    await db.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${tuples.join(', ')} ${opts.onConflict ?? ''}`,
      params,
    );
  }
}
