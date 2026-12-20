import {
  BeginTransactionCommand,
  CommitTransactionCommand,
  ExecuteStatementCommand,
  RollbackTransactionCommand,
  type RDSDataClient,
} from '@aws-sdk/client-rds-data';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  query,
  queryOne,
  resetDbForTests,
  whileResuming,
  transaction,
  withTenant,
} from './data-api';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

function fakeClient(handler: (cmd: unknown) => unknown) {
  const send = vi.fn(async (cmd: unknown) => handler(cmd));
  resetDbForTests({ send } as unknown as RDSDataClient);
  return send;
}

beforeEach(() => {
  process.env.DB_CLUSTER_ARN =
    'arn:aws:rds:ap-south-1:000000000000:cluster:test';
  process.env.DB_SECRET_ARN =
    'arn:aws:secretsmanager:ap-south-1:000000000000:secret:test';
  delete process.env.DB_NAME;
});

describe('query', () => {
  it('sends the statement with converted params and parses JSON rows', async () => {
    const send = fakeClient(() => ({
      formattedRecords: '[{"id":1,"name":"Asha"}]',
    }));
    const rows = await query('SELECT * FROM contacts WHERE name = :name', {
      name: 'Asha',
    });
    expect(rows).toEqual([{ id: 1, name: 'Asha' }]);
    const cmd = send.mock.calls[0][0] as ExecuteStatementCommand;
    expect(cmd).toBeInstanceOf(ExecuteStatementCommand);
    expect(cmd.input).toMatchObject({
      database: 'wacrm',
      formatRecordsAs: 'JSON',
      parameters: [{ name: 'name', value: { stringValue: 'Asha' } }],
    });
  });

  it('returns [] when the statement returns no records', async () => {
    fakeClient(() => ({}));
    expect(await query('UPDATE x SET y = 1')).toEqual([]);
    expect(await queryOne('SELECT 1')).toBeNull();
  });

  it('fails clearly without configuration', async () => {
    delete process.env.DB_CLUSTER_ARN;
    resetDbForTests();
    await expect(query('SELECT 1')).rejects.toThrow(/DB_CLUSTER_ARN/);
  });
});

describe('transaction', () => {
  it('commits after the callback succeeds', async () => {
    const send = fakeClient((cmd) =>
      cmd instanceof BeginTransactionCommand ? { transactionId: 'tx-1' } : {}
    );
    const out = await transaction(async (tx) => {
      await tx.query('SELECT 1');
      return 'ok';
    });
    expect(out).toBe('ok');
    const kinds = send.mock.calls.map(([c]) => (c as object).constructor);
    expect(kinds).toEqual([
      BeginTransactionCommand,
      ExecuteStatementCommand,
      CommitTransactionCommand,
    ]);
    expect(
      (send.mock.calls[1][0] as ExecuteStatementCommand).input.transactionId
    ).toBe('tx-1');
  });

  it('rolls back and rethrows when the callback throws', async () => {
    const send = fakeClient((cmd) =>
      cmd instanceof BeginTransactionCommand ? { transactionId: 'tx-2' } : {}
    );
    await expect(
      transaction(async () => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    const last = send.mock.calls.at(-1)![0];
    expect(last).toBeInstanceOf(RollbackTransactionCommand);
  });
});

describe('withTenant', () => {
  it('sets the tenant settings first, inside the same transaction', async () => {
    const send = fakeClient((cmd) =>
      cmd instanceof BeginTransactionCommand ? { transactionId: 'tx-3' } : {}
    );
    await withTenant({ accountId: ACCOUNT, userId: USER }, (tx) =>
      tx.query('SELECT * FROM contacts')
    );
    const role = send.mock.calls[1][0] as ExecuteStatementCommand;
    expect(role.input.sql).toBe('SET LOCAL ROLE authenticated');
    expect(role.input.transactionId).toBe('tx-3');
    const first = send.mock.calls[2][0] as ExecuteStatementCommand;
    expect(first.input.sql).toContain("set_config('app.user_id'");
    // The Data API's JSON format rejects two result columns with the
    // same name, so each set_config() needs its own alias.
    const aliases = [...first.input.sql!.matchAll(/\bAS\s+(\w+)/gi)].map(
      (m) => m[1]
    );
    expect(aliases).toEqual(['user_id', 'account_id']);
    expect(first.input.transactionId).toBe('tx-3');
    expect(first.input.parameters).toEqual([
      { name: 'account_id', value: { stringValue: ACCOUNT }, typeHint: 'UUID' },
      { name: 'user_id', value: { stringValue: USER }, typeHint: 'UUID' },
    ]);
    expect((send.mock.calls[3][0] as ExecuteStatementCommand).input.sql).toBe(
      'SELECT * FROM contacts'
    );
  });

  it("refuses ids that aren't UUIDs before touching the database", async () => {
    const send = fakeClient(() => ({}));
    await expect(
      withTenant({ accountId: "' OR 1=1 --", userId: USER }, async () => null)
    ).rejects.toThrow(/valid account id/);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('whileResuming', () => {
  const resuming = Object.assign(new Error('resuming'), {
    name: 'DatabaseResumingException',
  });
  const noSleep = () => Promise.resolve();

  it('retries while the cluster is resuming, then returns', async () => {
    const call = vi
      .fn()
      .mockRejectedValueOnce(resuming)
      .mockRejectedValueOnce(resuming)
      .mockResolvedValue('ok');
    await expect(whileResuming(call, noSleep)).resolves.toBe('ok');
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('does not retry other errors', async () => {
    const call = vi.fn().mockRejectedValue(new Error('syntax error'));
    await expect(whileResuming(call, noSleep)).rejects.toThrow('syntax error');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last delay', async () => {
    const call = vi.fn().mockRejectedValue(resuming);
    await expect(whileResuming(call, noSleep)).rejects.toBe(resuming);
    expect(call).toHaveBeenCalledTimes(7);
  });
});
