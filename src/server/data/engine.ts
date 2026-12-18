import { MAX_ROWS, type DataResponse, type Executor, type QueryAst } from '@/lib/data/ast';
import { compile, type CompiledQuery } from './compile';
import { CardinalityError, pgFailure, QueryError } from './errors';
import type { DbSchema } from './schema';

/**
 * Runs ASTs against Postgres through any SQL runner: the Data API in the
 * app (./executors.ts), node-postgres in the integration tests. Owns
 * everything between "compiled SQL" and "supabase-js-shaped response":
 * parsing the JSON result, single()/maybeSingle(), counts, and turning
 * database errors into PostgrestError values.
 */

export type SqlParams = Record<string, string | null>;

export interface SqlRunner {
  query(sql: string, params: SqlParams): Promise<Record<string, unknown>[]>;
}

/**
 * Run `fn` with a runner. `atomic` is true when the work must be able
 * to roll back (a mutation with single()); tenant runners are always
 * transactional anyway.
 */
export type RunWith = <R>(
  fn: (db: SqlRunner) => Promise<R>,
  atomic: boolean
) => Promise<R>;

export interface EngineOptions {
  run: RunWith;
  schema: () => Promise<DbSchema>;
  /** Browser requests: only objects granted to `authenticated`. */
  exposedOnly?: boolean;
  maxRows?: number;
  /** Called once when a name is missing, so new migrations are picked up. */
  refreshSchema?: () => void;
}

function respond<T>(
  data: T | null,
  status: number,
  count: number | null = null
): DataResponse<T> {
  return { data, error: null, count, status, statusText: statusText(status) };
}

function statusText(status: number): string {
  return (
    {
      200: 'OK',
      201: 'Created',
      204: 'No Content',
      206: 'Partial Content',
      300: 'Multiple Choices',
      400: 'Bad Request',
      401: 'Unauthorized',
      403: 'Forbidden',
      404: 'Not Found',
      406: 'Not Acceptable',
      409: 'Conflict',
      416: 'Range Not Satisfiable',
      500: 'Internal Server Error',
      503: 'Service Unavailable',
    } as Record<number, string>
  )[status] ?? '';
}

export function errorResponse(
  error: DataResponse['error'],
  status: number
): DataResponse {
  return { data: null, error, count: null, status, statusText: statusText(status) };
}

function parseData(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  return typeof raw === 'string' ? JSON.parse(raw) : raw;
}

function successStatus(ast: QueryAst, compiled: CompiledQuery): number {
  if (ast.kind === 'insert' || ast.kind === 'upsert') return 201;
  if (compiled.isMutation && !compiled.returnsRow) return 204;
  return 200;
}

const NAME_ERRORS = new Set(['PGRST200', 'PGRST202', 'PGRST204', 'PGRST205', '42703']);

export function createEngine(opts: EngineOptions): Executor {
  const compileOpts = {
    exposedOnly: opts.exposedOnly ?? false,
    maxRows: opts.maxRows ?? MAX_ROWS,
  };

  async function compileFresh(ast: QueryAst): Promise<CompiledQuery> {
    try {
      return compile(ast, await opts.schema(), compileOpts);
    } catch (err) {
      if (err instanceof QueryError && NAME_ERRORS.has(err.code) && opts.refreshSchema) {
        opts.refreshSchema();
        return compile(ast, await opts.schema(), compileOpts);
      }
      throw err;
    }
  }

  async function execute(ast: QueryAst): Promise<DataResponse> {
    let compiled: CompiledQuery;
    try {
      compiled = await compileFresh(ast);
    } catch (err) {
      if (err instanceof QueryError) return errorResponse(err.toDataError(), err.status);
      throw err;
    }

    const atomic = compiled.isMutation && ast.cardinality !== undefined;
    try {
      const { data, count } = await opts.run(async (db) => {
        const rows = await db.query(compiled.sql, compiled.params);
        if (!compiled.returnsRow) return { data: null, count: null };
        const row = rows[0] ?? {};
        let data = parseData(row.data);
        const count =
          row.count === null || row.count === undefined ? null : Number(row.count);
        if (ast.cardinality && compiled.isList && Array.isArray(data)) {
          if (data.length > 1 || (data.length === 0 && ast.cardinality === 'one')) {
            // Inside the transaction: a mutation that hit the wrong
            // number of rows is rolled back, as PostgREST does.
            throw new CardinalityError(data.length);
          }
          data = data[0] ?? null;
        }
        return { data, count };
      }, atomic);

      if (
        count !== null &&
        compiled.offset > 0 &&
        compiled.offset >= count &&
        ast.kind !== 'rpc'
      ) {
        return errorResponse(
          {
            message: 'Requested range not satisfiable',
            code: 'PGRST103',
            details: `An offset of ${compiled.offset} was requested, but there are only ${count} rows.`,
            hint: null,
          },
          416
        );
      }
      const status = successStatus(ast, compiled);
      return respond(data, status, count);
    } catch (err) {
      if (err instanceof QueryError) return errorResponse(err.toDataError(), err.status);
      const failure = pgFailure(err);
      if (failure) return errorResponse(failure.error, failure.status);
      throw err;
    }
  }

  return { execute };
}
