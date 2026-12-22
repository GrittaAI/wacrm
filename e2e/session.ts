// Test users for the e2e run: each gets a row in auth.users (which, as on
// a real first sign-in, sets up their account and profile) and session
// cookies signed with the fake user pool's key.
import { createPrivateKey, createSign, randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import pg from 'pg';

import { DataClient } from '@/lib/data/builder';
import { fetchExecutor } from '@/lib/data/client';

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

function sign(payload: Record<string, unknown>) {
  const { privateKeyPem, kid } = inject('e2e');
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64(payload);
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(createPrivateKey(privateKeyPem));
  return `${head}.${body}.${sig.toString('base64url')}`;
}

export function pgClient() {
  return new pg.Client({ database: inject('e2e').database });
}

export interface Coach {
  id: string;
  email: string;
  name: string;
  accountId: string;
  cookie: string;
  /** fetch against the app, signed in as this coach. */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** The browser data client, signed in as this coach. */
  db: DataClient;
}

export async function createCoach(name: string): Promise<Coach> {
  const { app, issuer, clientId } = inject('e2e');
  const id = randomUUID();
  const email = `${name.toLowerCase().replace(/\W+/g, '.')}.${id.slice(0, 6)}@e2e.test`;

  const c = pgClient();
  await c.connect();
  try {
    await c.query(
      `INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ($1, $2, $3)`,
      [id, email, JSON.stringify({ full_name: name })]
    );
  } finally {
    await c.end();
  }

  const now = Math.floor(Date.now() / 1000);
  const access = sign({ sub: id, iss: issuer, client_id: clientId, token_use: 'access', scope: 'aws.cognito.signin.user.admin', iat: now - 5, exp: now + 3600 });
  const idToken = sign({ sub: id, iss: issuer, aud: clientId, token_use: 'id', email, email_verified: true, name, iat: now - 5, exp: now + 3600, auth_time: now - 5 });
  const cookie = `wacrm_at=${access}; wacrm_it=${idToken}`;

  const coachFetch = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set('cookie', cookie);
    headers.set('origin', app);
    headers.set('sec-fetch-site', 'same-origin');
    return fetch(new URL(path, app), { ...init, headers, redirect: 'manual' });
  };
  const db = new DataClient(fetchExecutor('/api/data', (input, init) => coachFetch(String(input), init)));

  // The account the bootstrap trigger made for this user.
  const me = await db.from('profiles').select('account_id').eq('user_id', id).maybeSingle();
  const accountId = (me.data as { account_id?: string } | null)?.account_id;
  if (!accountId) throw new Error(`no account for ${email}: ${JSON.stringify(me.error)}`);

  return { id, email, name, accountId, cookie, fetch: coachFetch, db };
}

/** fetch without a session (the client's own phone, a stranger). */
export function anonymous(path: string, init: RequestInit = {}) {
  return fetch(new URL(path, inject('e2e').app), { ...init, redirect: 'manual' });
}
