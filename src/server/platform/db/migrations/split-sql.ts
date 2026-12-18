/**
 * Split a Postgres script into single statements.
 *
 * The RDS Data API runs one statement per call, so migration files have
 * to be cut at top-level semicolons. A semicolon only ends a statement
 * outside of: '…' and E'…' strings, "…" identifiers, $tag$…$tag$ bodies
 * (functions, DO blocks), -- line comments and nested block comments.
 * Statements that are only whitespace or comments are dropped.
 */
export function splitSqlStatements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  let hasCode = false;
  const n = sql.length;

  const push = (end: number) => {
    const stmt = sql.slice(start, end).trim();
    if (hasCode && stmt) out.push(stmt);
    hasCode = false;
  };

  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];

    // -- line comment
    if (c === '-' && next === '-') {
      const eol = sql.indexOf('\n', i);
      i = eol === -1 ? n : eol + 1;
      continue;
    }

    // /* block comment */ (Postgres allows nesting)
    if (c === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth > 0) throw new Error('Unterminated block comment');
      continue;
    }

    // 'string' or E'string' ('' escapes always; \' escapes in E-strings)
    if (c === "'") {
      const escapeString =
        i > 0 && /[eE]/.test(sql[i - 1]) && !/\w/.test(sql[i - 2] ?? '');
      hasCode = true;
      i++;
      for (;;) {
        if (i >= n) throw new Error('Unterminated string literal');
        if (escapeString && sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // "quoted identifier"
    if (c === '"') {
      hasCode = true;
      const close = sql.indexOf('"', i + 1);
      if (close === -1) throw new Error('Unterminated quoted identifier');
      i = close + 1;
      continue;
    }

    // $tag$ … $tag$ (tag may be empty). A `$` that follows an identifier
    // character is part of a name/positional param, not a quote.
    if (c === '$' && !/[\w$]/.test(sql[i - 1] ?? '')) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        hasCode = true;
        const tag = m[0];
        const close = sql.indexOf(tag, i + tag.length);
        if (close === -1)
          throw new Error(`Unterminated dollar-quoted string ${tag}`);
        i = close + tag.length;
        continue;
      }
    }

    if (c === ';') {
      push(i);
      start = i + 1;
      i++;
      continue;
    }

    if (!/\s/.test(c)) hasCode = true;
    i++;
  }

  push(n);
  return out;
}
