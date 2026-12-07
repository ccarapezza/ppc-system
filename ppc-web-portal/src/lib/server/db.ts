// Sólo servidor. La base propia del portal (ppc_portal, en el PostgreSQL que
// ya usa OpenRemote): grupos e invitaciones. Pocas conexiones a propósito: ese
// PostgreSQL tiene 50 en total y son, antes que nada, de OpenRemote.
import pg from 'pg';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface Db extends Queryable {
  // Todo o nada: si `work` falla, no queda ningún cambio
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface PgTarget {
  query(text: string, params?: unknown[]): Promise<unknown>;
}

async function run<T>(target: PgTarget, text: string, params?: unknown[]): Promise<QueryResult<T>> {
  const answer = await target.query(text, params);
  // Varias sentencias en un mismo texto devuelven una lista: vale la última
  const last = (Array.isArray(answer) ? answer[answer.length - 1] : answer) as { rows?: T[]; rowCount?: number | null };
  return { rows: last?.rows ?? [], rowCount: last?.rowCount ?? 0 };
}

export function createDb(connectionString: string, options: { max?: number } = {}): Db {
  const pool = new pg.Pool({
    connectionString,
    max: options.max ?? 3,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000,
    application_name: 'ppc-portal',
  });
  // Una conexión en reposo que se corta (reinicio del PostgreSQL) no tiene que
  // tirar abajo el portal: el pool abre otra cuando haga falta
  pool.on('error', (err) => console.error('[db] se cortó una conexión en reposo:', err.message));

  return {
    query<T>(text: string, params?: unknown[]) {
      return run<T>(pool, text, params);
    },
    async transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      // Una conexión que no pudo deshacer la transacción no vuelve al pool
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await work({
          query<R>(text: string, params?: unknown[]) {
            return run<R>(client, text, params);
          },
        });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => { broken = true; });
        throw err;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

// Código de error de PostgreSQL, si lo que falló fue una consulta
export function pgCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : undefined;
}
export const UNIQUE_VIOLATION = '23505';
