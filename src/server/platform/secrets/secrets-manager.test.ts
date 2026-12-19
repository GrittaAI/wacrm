import {
  GetSecretValueCommand,
  type SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppSecretsError,
  loadAppSecretsIntoEnv,
  parseSecretArns,
  resetSecretsForTests,
} from './secrets-manager';

const GEN =
  'arn:aws:secretsmanager:ap-south-1:111122223333:secret:wacrm/encryption-key-AbCdEf';
const META =
  'arn:aws:secretsmanager:ap-south-1:111122223333:secret:wacrm/meta-GhIjKl';

function fakeClient(secrets: Record<string, unknown>) {
  const send = vi.fn(async (cmd: GetSecretValueCommand) => {
    const id = cmd.input.SecretId as string;
    if (!(id in secrets)) {
      const err = new Error(`Secrets Manager can't find the specified secret.`);
      err.name = 'ResourceNotFoundException';
      throw err;
    }
    const value = secrets[id];
    if (value instanceof Error) throw value;
    return typeof value === 'string'
      ? { SecretString: value }
      : { SecretBinary: new Uint8Array([1]) };
  });
  resetSecretsForTests({ send } as unknown as SecretsManagerClient);
  return send;
}

beforeEach(() => resetSecretsForTests());

describe('parseSecretArns', () => {
  it('splits, trims, drops blanks and duplicates', () => {
    expect(parseSecretArns(` ${GEN} ,,${META}, ${GEN}`)).toEqual([GEN, META]);
    expect(parseSecretArns(undefined)).toEqual([]);
    expect(parseSecretArns(' , ')).toEqual([]);
  });
});

describe('loadAppSecretsIntoEnv', () => {
  it('does nothing without APP_SECRET_ARNS', async () => {
    const send = fakeClient({});
    const env: Record<string, string | undefined> = {};
    expect(await loadAppSecretsIntoEnv({ env })).toEqual({
      loaded: [],
      alreadySet: [],
      placeholders: [],
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('sets each variable from every listed secret', async () => {
    const send = fakeClient({
      [GEN]: JSON.stringify({ ENCRYPTION_KEY: 'a'.repeat(64) }),
      [META]: JSON.stringify({
        META_APP_SECRET: 'meta-secret',
        AUTOMATION_CRON_SECRET: 'cron',
      }),
    });
    const env: Record<string, string | undefined> = {
      APP_SECRET_ARNS: `${GEN},${META}`,
    };
    const res = await loadAppSecretsIntoEnv({ env });
    expect(res.loaded.sort()).toEqual([
      'AUTOMATION_CRON_SECRET',
      'ENCRYPTION_KEY',
      'META_APP_SECRET',
    ]);
    expect(env.ENCRYPTION_KEY).toBe('a'.repeat(64));
    expect(env.META_APP_SECRET).toBe('meta-secret');
    expect(send).toHaveBeenCalledTimes(2);
    expect((send.mock.calls[0][0] as GetSecretValueCommand).input).toEqual({
      SecretId: GEN,
    });
  });

  it('reads process.env by default', async () => {
    fakeClient({ [GEN]: JSON.stringify({ WACRM_TEST_SECRET_X: 'v' }) });
    process.env.APP_SECRET_ARNS = GEN;
    delete process.env.WACRM_TEST_SECRET_X;
    try {
      await loadAppSecretsIntoEnv();
      expect(process.env.WACRM_TEST_SECRET_X).toBe('v');
    } finally {
      delete process.env.APP_SECRET_ARNS;
      delete process.env.WACRM_TEST_SECRET_X;
    }
  });

  it('never overrides a variable that is already set', async () => {
    fakeClient({
      [GEN]: JSON.stringify({ ENCRYPTION_KEY: 'from-secret', OTHER: 'x' }),
    });
    const env: Record<string, string | undefined> = {
      ENCRYPTION_KEY: 'from-env',
      OTHER: '',
    };
    const res = await loadAppSecretsIntoEnv({ arns: GEN, env });
    expect(env.ENCRYPTION_KEY).toBe('from-env');
    expect(env.OTHER).toBe('x');
    expect(res).toEqual({
      loaded: ['OTHER'],
      alreadySet: ['ENCRYPTION_KEY'],
      placeholders: [],
    });
  });

  it('skips the set-me placeholder and empty values', async () => {
    fakeClient({
      [META]: JSON.stringify({ META_APP_SECRET: 'set-me', EMPTY: '' }),
    });
    const env: Record<string, string | undefined> = {};
    const res = await loadAppSecretsIntoEnv({ arns: META, env });
    expect(env.META_APP_SECRET).toBeUndefined();
    expect(env.EMPTY).toBeUndefined();
    expect(res.placeholders).toEqual(['META_APP_SECRET', 'EMPTY']);
  });

  it('fetches each secret once per process', async () => {
    const send = fakeClient({ [GEN]: JSON.stringify({ A: '1' }) });
    await loadAppSecretsIntoEnv({ arns: GEN, env: {} });
    await Promise.all([
      loadAppSecretsIntoEnv({ arns: GEN, env: {} }),
      loadAppSecretsIntoEnv({ arns: GEN, env: {} }),
    ]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('applies the secrets that loaded, then throws naming the failures', async () => {
    fakeClient({ [GEN]: JSON.stringify({ A: '1' }) });
    const env: Record<string, string | undefined> = {};
    const err = await loadAppSecretsIntoEnv({
      arns: `${GEN},${META}`,
      env,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppSecretsError);
    expect((err as AppSecretsError).failures).toEqual([
      {
        arn: META,
        reason: `ResourceNotFoundException: Secrets Manager can't find the specified secret.`,
      },
    ]);
    expect((err as Error).message).toContain(META);
    expect(env.A).toBe('1');
  });

  it('retries a secret whose fetch failed', async () => {
    const send = fakeClient({});
    await expect(
      loadAppSecretsIntoEnv({ arns: GEN, env: {} })
    ).rejects.toBeInstanceOf(AppSecretsError);
    send.mockResolvedValueOnce({ SecretString: '{"A":"1"}' } as never);
    const env: Record<string, string | undefined> = {};
    await loadAppSecretsIntoEnv({ arns: GEN, env });
    expect(env.A).toBe('1');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['not JSON', 'not json at all: hunter2', /not valid JSON/],
    ['an array', '["hunter2"]', /must be a JSON object/],
    ['a bad key', '{"lower-case":"hunter2"}', /not an environment variable/],
    ['a non-string value', '{"PORT":1234}', /value of PORT must be a string/],
  ])('rejects a secret that is %s without echoing it', async (_, raw, re) => {
    fakeClient({ [GEN]: raw });
    const err = (await loadAppSecretsIntoEnv({ arns: GEN, env: {} }).catch(
      (e: unknown) => e
    )) as Error;
    expect(err).toBeInstanceOf(AppSecretsError);
    expect(err.message).toMatch(re);
    expect(err.message).not.toContain('hunter2');
    expect(err.message).not.toContain('1234');
  });

  it('rejects binary secrets', async () => {
    fakeClient({ [GEN]: 0 });
    await expect(loadAppSecretsIntoEnv({ arns: GEN, env: {} })).rejects.toThrow(
      /binary secrets are not supported/
    );
  });
});
