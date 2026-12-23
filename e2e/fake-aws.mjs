// Test-only stand-in for the AWS services the app talks to, so the real
// production build can run end to end on a local Postgres:
//   - RDS Data API (ExecuteStatement, Begin/Commit/RollbackTransaction)
//     answered from Postgres, with the Data API's JSON record format
//   - S3 object PUT/GET for presigned uploads (stored in memory)
//   - the Cognito user pool's JWKS, so session tokens minted by the
//     tests verify like real ones (see preload.cjs)
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Data API JSON records: timestamps as `YYYY-MM-DD HH:MM:SS[.fff]` in UTC
// without a zone, bigint as a number, json/jsonb as their text.
const raw = (v) => v;
pg.types.setTypeParser(1114, raw);
pg.types.setTypeParser(1184, (v) => v.replace(/[+-]\d\d(:\d\d)?$/, ''));
pg.types.setTypeParser(1082, raw);
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(114, raw);
pg.types.setTypeParser(3802, raw);

const CASTS = { UUID: '::uuid', TIMESTAMP: '::timestamp', DATE: '::date', DECIMAL: '::numeric' };

/** `:name` → `$n`, skipping string literals, quoted names, comments and `::` casts. */
export function toPositional(sql, parameters = []) {
  const byName = new Map(parameters.map((p) => [p.name, p]));
  const order = [];
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const two = sql.slice(i, i + 2);
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === c && sql[j + 1] === c) j += 2;
        else if (sql[j] === c) break;
        else j++;
      }
      out += sql.slice(i, j + 1);
      i = j + 1;
    } else if (two === '--') {
      const j = sql.indexOf('\n', i);
      const end = j === -1 ? sql.length : j;
      out += sql.slice(i, end);
      i = end;
    } else if (two === '/*') {
      const j = sql.indexOf('*/', i + 2);
      const end = j === -1 ? sql.length : j + 2;
      out += sql.slice(i, end);
      i = end;
    } else if (c === '$' && /^\$[A-Za-z_]*\$/.test(sql.slice(i))) {
      const tag = sql.slice(i).match(/^\$[A-Za-z_]*\$/)[0];
      const j = sql.indexOf(tag, i + tag.length);
      const end = j === -1 ? sql.length : j + tag.length;
      out += sql.slice(i, end);
      i = end;
    } else if (two === '::') {
      out += '::';
      i += 2;
    } else if (c === ':' && /[A-Za-z_]/.test(sql[i + 1] ?? '')) {
      const name = sql.slice(i + 1).match(/^[A-Za-z_]\w*/)[0];
      const p = byName.get(name);
      if (!p) throw Object.assign(new Error(`missing parameter :${name}`), { badRequest: true });
      let n = order.indexOf(name);
      if (n === -1) n = order.push(name) - 1;
      out += `$${n + 1}${CASTS[p.typeHint] ?? ''}`;
      i += name.length + 1;
    } else {
      out += c;
      i++;
    }
  }
  const values = order.map((name) => {
    const v = byName.get(name).value ?? {};
    if (v.isNull) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('longValue' in v) return v.longValue;
    if ('doubleValue' in v) return v.doubleValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('blobValue' in v) return Buffer.from(v.blobValue, 'base64');
    return null;
  });
  return { text: out, values };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startFakeAws({ database, port, jwks }) {
  const pool = new pg.Pool({ database, max: 20, options: '-c TimeZone=UTC' });
  // (TimeZone UTC: the Data API's session zone on Aurora.)
  const transactions = new Map();
  const objects = new Map();
  const log = [];
  // Speed profiling only (FAKE_DATA_API_DELAY_MS): each Data API call waits
  // this long first, standing in for the trip to Aurora, and is counted so a
  // test can read how many calls a screen made (GET /__stats, POST /__stats/reset).
  const delayMs = Number(process.env.FAKE_DATA_API_DELAY_MS ?? 0) || 0;
  const stats = { calls: 0, byPath: {} };

  async function dataApi(path, body) {
    if (path === '/BeginTransaction') {
      const client = await pool.connect();
      await client.query('BEGIN');
      const id = randomUUID();
      transactions.set(id, client);
      return { transactionId: id };
    }
    if (path === '/CommitTransaction' || path === '/RollbackTransaction') {
      const client = transactions.get(body.transactionId);
      if (!client) throw Object.assign(new Error('Transaction not found'), { badRequest: true });
      transactions.delete(body.transactionId);
      try {
        await client.query(path === '/CommitTransaction' ? 'COMMIT' : 'ROLLBACK');
      } finally {
        client.release();
      }
      return {
        transactionStatus:
          path === '/CommitTransaction' ? 'Transaction Committed' : 'Rollback Complete',
      };
    }
    if (path === '/Execute') {
      const { text, values } = toPositional(body.sql, body.parameters);
      const client = body.transactionId ? transactions.get(body.transactionId) : pool;
      if (!client) throw Object.assign(new Error('Transaction not found'), { badRequest: true });
      const res = await client.query(text, values);
      const r = Array.isArray(res) ? res[res.length - 1] : res;
      return {
        numberOfRecordsUpdated: r.command === 'SELECT' ? 0 : (r.rowCount ?? 0),
        formattedRecords: JSON.stringify(r.rows ?? []),
      };
    }
    throw Object.assign(new Error(`Unknown Data API call ${path}`), { badRequest: true });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const host = (req.headers.host ?? '').split(':')[0];
    try {
      if (url.pathname.endsWith('/.well-known/jwks.json')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(jwks));
      }
      if (url.pathname === '/__stats') {
        if (req.method === 'POST') { stats.calls = 0; stats.byPath = {}; }
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(stats));
      }
      if (req.method === 'POST' && /^\/(Execute|BeginTransaction|CommitTransaction|RollbackTransaction)$/.test(url.pathname)) {
        const body = JSON.parse((await readBody(req)).toString() || '{}');
        stats.calls += 1;
        stats.byPath[url.pathname] = (stats.byPath[url.pathname] ?? 0) + 1;
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        try {
          const out = await dataApi(url.pathname, body);
          res.writeHead(200, { 'content-type': 'application/json' });
          return res.end(JSON.stringify(out));
        } catch (err) {
          log.push({ sql: body.sql, error: err.message });
          res.writeHead(400, {
            'content-type': 'application/json',
            'x-amzn-errortype': err.badRequest ? 'BadRequestException' : 'DatabaseErrorException',
          });
          // Aurora's Data API ends the message with the SQLSTATE, which is
          // how the app tells a unique violation from any other failure.
          const state = err.code ? `; SQLState: ${err.code}` : '';
          return res.end(JSON.stringify({ message: `ERROR: ${err.message}${state}` }));
        }
      }
      // S3: virtual-host style (bucket.localhost) or path style.
      const key = host.endsWith('.localhost') ? `${host.split('.')[0]}${url.pathname}` : url.pathname.slice(1);
      if (req.method === 'PUT') {
        objects.set(key, { body: await readBody(req), type: req.headers['content-type'] ?? 'application/octet-stream' });
        res.writeHead(200, { etag: '"e2e"' });
        return res.end();
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const o = objects.get(key);
        if (!o) {
          res.writeHead(404, { 'content-type': 'application/xml' });
          return res.end('<Error><Code>NoSuchKey</Code></Error>');
        }
        // Like S3, serve byte ranges: an <audio> player reads the end of an
        // Ogg file this way to learn how long it is.
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
        if (range && req.method === 'GET' && (range[1] || range[2])) {
          const size = o.body.length;
          let start = range[1] ? Number(range[1]) : size - Number(range[2]);
          let end = range[1] && range[2] ? Number(range[2]) : size - 1;
          start = Math.max(0, start);
          end = Math.min(end, size - 1);
          if (start > end) {
            res.writeHead(416, { 'content-range': `bytes */${size}` });
            return res.end();
          }
          res.writeHead(206, {
            'content-type': o.type,
            'accept-ranges': 'bytes',
            'content-range': `bytes ${start}-${end}/${size}`,
            'content-length': end - start + 1,
          });
          return res.end(o.body.subarray(start, end + 1));
        }
        res.writeHead(200, { 'content-type': o.type, 'content-length': o.body.length, 'accept-ranges': 'bytes' });
        return res.end(req.method === 'HEAD' ? undefined : o.body);
      }
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(404);
      res.end();
    } catch (err) {
      res.writeHead(500);
      res.end(String(err?.message ?? err));
    }
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return {
    objects,
    log,
    async close() {
      await new Promise((r) => server.close(r));
      for (const c of transactions.values()) c.release();
      await pool.end();
    },
  };
}
