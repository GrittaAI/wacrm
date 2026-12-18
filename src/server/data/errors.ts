import type { DataError } from '@/lib/data/ast';

/**
 * A request the engine refuses before it reaches Postgres (unknown
 * table, ambiguous embed, …), with PostgREST's code where one exists.
 */
export class QueryError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly details: string | null = null,
    readonly hint: string | null = null
  ) {
    super(message);
    this.name = 'QueryError';
  }

  toDataError(): DataError {
    return {
      message: this.message,
      code: this.code,
      details: this.details,
      hint: this.hint,
    };
  }
}

/** Thrown inside a transaction to roll a mutation back after single(). */
export class CardinalityError extends QueryError {
  constructor(rows: number) {
    super(
      'Cannot coerce the result to a single JSON object',
      'PGRST116',
      406,
      `The result contains ${rows} rows`
    );
    this.name = 'CardinalityError';
  }
}

const SQLSTATE_RE = /^[0-9A-Z]{5}$/;

/** HTTP status PostgREST uses for a SQLSTATE. */
export function statusForSqlState(code: string): number {
  if (code === '42501') return 403;
  if (code === '23505' || code === '23503') return 409;
  if (code === '42P01' || code === '42883') return 404;
  if (code.startsWith('08') || code.startsWith('53') || code.startsWith('57')) {
    return 503;
  }
  if (code === 'XX000' || code.startsWith('XX')) return 500;
  return 400;
}

export interface PgFailure {
  error: DataError;
  status: number;
}

/**
 * Turn a database failure into a PostgrestError-shaped value, or null
 * when it isn't one (network, configuration: those stay exceptions).
 *
 *  - node-postgres errors carry `code`, `detail`, `hint`.
 *  - The RDS Data API puts the SQLSTATE in the message:
 *    `ERROR: duplicate key value …\n  Detail: Key (id)=(…) already exists.; SQLState: 23505`
 */
export function pgFailure(err: unknown): PgFailure | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as {
    code?: unknown;
    message?: unknown;
    detail?: unknown;
    hint?: unknown;
    name?: unknown;
  };
  const message = typeof e.message === 'string' ? e.message : '';

  if (typeof e.code === 'string' && SQLSTATE_RE.test(e.code) && 'severity' in e) {
    return {
      error: {
        message,
        code: e.code,
        details: typeof e.detail === 'string' ? e.detail : null,
        hint: typeof e.hint === 'string' ? e.hint : null,
      },
      status: statusForSqlState(e.code),
    };
  }

  const state = /SQLState: ([0-9A-Z]{5})/.exec(message);
  if (!state) return null;
  const body = message.slice(0, state.index).replace(/;\s*$/, '');
  const field = (name: string) => {
    const m = new RegExp(`\\n\\s*${name}: ([\\s\\S]*?)(?=\\n\\s*[A-Z][a-z]+: |$)`).exec(body);
    return m ? m[1].trim() : null;
  };
  const first = body.split('\n')[0].replace(/^ERROR:\s*/, '').trim();
  return {
    error: {
      message: first,
      code: state[1],
      details: field('Detail'),
      hint: field('Hint'),
    },
    status: statusForSqlState(state[1]),
  };
}
