// Starts everything the e2e tests drive: a fresh, migrated Postgres
// database, the fake AWS services (fake-aws.mjs) and the real production
// build of the app (`next start`). Run with `npm run test:e2e` after
// `npm run build`. Needs a local Postgres reachable through the usual
// PGHOST/PGUSER/PGPASSWORD variables.
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { startFakeAws } from './fake-aws.mjs';

export const E2E = {
  database: process.env.E2E_DATABASE ?? 'wacrm_e2e',
  fakePort: 4590,
  appPort: 3190,
  region: 'ap-south-1',
  poolId: 'ap-south-1_E2ePool',
  clientId: 'e2e-client',
  bucket: 'e2e-media',
  cronSecret: 'e2e-cron-secret',
};

declare module 'vitest' {
  export interface ProvidedContext {
    e2e: {
      app: string;
      fake: string;
      privateKeyPem: string;
      kid: string;
      issuer: string;
      clientId: string;
      cronSecret: string;
      database: string;
    };
  }
}

const root = path.resolve(__dirname, '..');

async function waitFor(url: string, child: ChildProcess, ms = 90_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`next start exited (${child.exitCode})`);
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${url} did not come up`);
}

export default async function setup(project: TestProject) {
  if (!existsSync(path.join(root, '.next', 'BUILD_ID'))) {
    throw new Error('No production build: run `npm run build` first.');
  }

  // A server left over from an earlier run would answer in place of this one.
  for (const port of [E2E.appPort, E2E.fakePort]) {
    const busy = await fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false);
    if (busy) throw new Error(`Port ${port} is already in use; stop the earlier e2e server first.`);
  }

  // 1. A fresh database with every migration applied.
  const env = { ...process.env, PGDATABASE: 'postgres', PGOPTIONS: '-c client_min_messages=warning' };
  execSync(`dropdb --if-exists --force ${E2E.database} && createdb ${E2E.database}`, { env, stdio: 'inherit' });
  execSync(`npm run --silent db:migrate -- --print | psql -q -v ON_ERROR_STOP=1 -d ${E2E.database}`, {
    cwd: root,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
    shell: '/bin/bash',
  });

  // 2. A signing key standing in for the Cognito user pool's.
  const kid = 'e2e-key';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] };
  const fakeUrl = `http://127.0.0.1:${E2E.fakePort}`;
  const fake = await startFakeAws({ database: E2E.database, port: E2E.fakePort, jwks });

  // 3. The production build, pointed at the fakes.
  const app = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '-p', String(E2E.appPort)], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      NODE_OPTIONS: `--require ${path.join(__dirname, 'preload.cjs')}`,
      E2E_FAKE_AWS: fakeUrl,
      NO_PROXY: 'localhost,127.0.0.1,.localhost',
      no_proxy: 'localhost,127.0.0.1,.localhost',
      AWS_REGION: E2E.region,
      AWS_ACCESS_KEY_ID: 'e2e',
      AWS_SECRET_ACCESS_KEY: 'e2e',
      AWS_ENDPOINT_URL_RDS_DATA: fakeUrl,
      AWS_ENDPOINT_URL_S3: `http://localhost:${E2E.fakePort}`,
      DB_CLUSTER_ARN: `arn:aws:rds:${E2E.region}:000000000000:cluster:e2e`,
      DB_SECRET_ARN: `arn:aws:secretsmanager:${E2E.region}:000000000000:secret:e2e`,
      DB_NAME: E2E.database,
      COGNITO_USER_POOL_ID: E2E.poolId,
      COGNITO_CLIENT_ID: E2E.clientId,
      MEDIA_BUCKET: E2E.bucket,
      CRON_SECRET: E2E.cronSecret,
      NEXT_PUBLIC_SITE_URL: `http://localhost:${E2E.appPort}`,
      ENCRYPTION_KEY: '0'.repeat(64),
      META_APP_SECRET: 'e2e-meta-app-secret',
      // The stand-in WAHA server in the voice-notes test runs on localhost.
      WAHA_ALLOW_PRIVATE_HOSTS: 'true',
      // The site's own WhatsApp server, as a deployment sets it (the
      // role-permissions test runs a stand-in on this port).
      // E2E_NO_DEPLOY_WAHA=1 leaves both out, like a chat site whose
      // hosting settings name no server (waha-saved-server test).
      ...(process.env.E2E_NO_DEPLOY_WAHA === '1'
        ? { WAHA_BASE_URL: '', WAHA_API_KEY: '' }
        : { WAHA_BASE_URL: 'http://localhost:4596', WAHA_API_KEY: 'e2e-site-waha-key' }),
    },
  });
  const output: string[] = [];
  app.stdout?.on('data', (d) => output.push(String(d)));
  app.stderr?.on('data', (d) => output.push(String(d)));

  const appUrl = `http://localhost:${E2E.appPort}`;
  try {
    await waitFor(`${appUrl}/api/auth/session`, app);
  } catch (err) {
    app.kill('SIGTERM');
    await fake.close();
    throw new Error(`${(err as Error).message}\n${output.join('')}`);
  }

  project.provide('e2e', {
    app: appUrl,
    fake: fakeUrl,
    privateKeyPem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    kid,
    issuer: `https://cognito-idp.${E2E.region}.amazonaws.com/${E2E.poolId}`,
    clientId: E2E.clientId,
    cronSecret: E2E.cronSecret,
    database: E2E.database,
  });

  return async () => {
    app.kill('SIGTERM');
    await new Promise<void>((r) => {
      if (app.exitCode !== null) return r();
      const t = setTimeout(() => { app.kill('SIGKILL'); r(); }, 5000);
      app.once('exit', () => { clearTimeout(t); r(); });
    });
    if (process.env.E2E_SHOW_SERVER_LOG) console.log(output.join(''));
    const failed = fake.log as { sql: string; error: string }[];
    if (failed.length && process.env.E2E_SHOW_SQL_ERRORS) console.log(failed);
    await fake.close();
  };
}
