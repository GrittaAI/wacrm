import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';

/**
 * App secrets from AWS Secrets Manager.
 *
 * `APP_SECRET_ARNS` lists secret ARNs (comma-separated). Each secret's
 * SecretString is a JSON object mapping environment variable names to
 * string values, e.g. `{"ENCRYPTION_KEY":"…"}`. The CDK stack creates
 * them (generated values, plus `MetaSecrets` that a founder fills in
 * the console) and grants the app compute role read access.
 *
 * Rules:
 *  - A variable already set (non-empty) in the environment is kept;
 *    the secret never overrides it.
 *  - The value `set-me` is the stack's placeholder for a secret nobody
 *    has filled in yet; it is skipped, never loaded (a public, known
 *    value must not become e.g. the webhook signing secret).
 *  - Values are never logged or put in an error message. Errors name
 *    the secret ARN and the variable name only.
 *  - Each secret is fetched at most once per process (cached); a failed
 *    fetch is not cached, so a later call retries it.
 */

/** Value the stack stores for a secret a human still has to fill in. */
export const PLACEHOLDER_SECRET_VALUE = 'set-me';

const ENV_NAME_RE = /^[A-Z_][A-Z0-9_]*$/;
const SECRETS_MANAGER_ARN_RE = /^arn:aws[a-z-]*:secretsmanager:([a-z0-9-]+):/;

export interface AppSecretsLoadResult {
  /** Variables set from a secret by this call. */
  loaded: string[];
  /** Variables found in a secret but kept from the existing environment. */
  alreadySet: string[];
  /** Variables whose secret value is still the `set-me` placeholder. */
  placeholders: string[];
}

export interface LoadAppSecretsOptions {
  /** Defaults to `process.env.APP_SECRET_ARNS`. */
  arns?: string;
  /** Defaults to `process.env`. */
  env?: Record<string, string | undefined>;
}

/** One or more secrets could not be loaded. Never contains secret values. */
export class AppSecretsError extends Error {
  constructor(readonly failures: { arn: string; reason: string }[]) {
    super(
      'Could not load app secrets from Secrets Manager: ' +
        failures.map((f) => `${f.arn}: ${f.reason}`).join('; ')
    );
    this.name = 'AppSecretsError';
  }
}

type SecretValues = Record<string, string>;

const clients = new Map<string, SecretsManagerClient>();
const cache = new Map<string, Promise<SecretValues>>();
let clientOverride: SecretsManagerClient | undefined;

/** For tests: drop cached secrets/clients and optionally inject a client. */
export function resetSecretsForTests(client?: SecretsManagerClient) {
  cache.clear();
  clients.clear();
  clientOverride = client;
}

function clientFor(arn: string): SecretsManagerClient {
  if (clientOverride) return clientOverride;
  // The ARN names its region; fall back to the default chain's region.
  const region = SECRETS_MANAGER_ARN_RE.exec(arn)?.[1] ?? '';
  let client = clients.get(region);
  if (!client) {
    client = new SecretsManagerClient(region ? { region } : {});
    clients.set(region, client);
  }
  return client;
}

/** Split a comma-separated ARN list; blanks and duplicates dropped. */
export function parseSecretArns(value: string | undefined): string[] {
  if (!value) return [];
  const arns = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return [...new Set(arns)];
}

class SecretFormatError extends Error {}

async function fetchSecret(arn: string): Promise<SecretValues> {
  const res = await clientFor(arn).send(
    new GetSecretValueCommand({ SecretId: arn })
  );
  if (typeof res.SecretString !== 'string') {
    throw new SecretFormatError(
      'secret has no SecretString (binary secrets are not supported)'
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(res.SecretString);
  } catch {
    // JSON.parse's message quotes the input; don't pass it on.
    throw new SecretFormatError('SecretString is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SecretFormatError(
      'SecretString must be a JSON object of ENV_NAME -> value'
    );
  }
  const values: SecretValues = {};
  for (const [name, value] of Object.entries(parsed)) {
    if (!ENV_NAME_RE.test(name)) {
      throw new SecretFormatError(
        `key ${JSON.stringify(name)} is not an environment variable name (A-Z, 0-9, _)`
      );
    }
    if (typeof value !== 'string') {
      throw new SecretFormatError(`value of ${name} must be a string`);
    }
    values[name] = value;
  }
  return values;
}

function getSecret(arn: string): Promise<SecretValues> {
  let pending = cache.get(arn);
  if (!pending) {
    pending = fetchSecret(arn);
    cache.set(arn, pending);
    // Don't keep a failure: the next call may succeed (throttling, a
    // role that was attached late, a secret filled in since).
    pending.catch(() => cache.delete(arn));
  }
  return pending;
}

function describeError(err: unknown): string {
  if (err instanceof SecretFormatError) return err.message;
  // AWS SDK errors carry a name (AccessDeniedException,
  // ResourceNotFoundException, …) and a message that doesn't include
  // the secret value.
  if (err instanceof Error) {
    return err.name && err.name !== 'Error'
      ? `${err.name}: ${err.message}`
      : err.message;
  }
  return String(err);
}

/**
 * Read every secret named in `APP_SECRET_ARNS` and copy its values into
 * `process.env` where a variable isn't already set.
 *
 * Secrets that load are applied even when another fails; the failures
 * are then thrown together as an `AppSecretsError`. Returns variable
 * names only, never values.
 */
export async function loadAppSecretsIntoEnv(
  options: LoadAppSecretsOptions = {}
): Promise<AppSecretsLoadResult> {
  const env = options.env ?? process.env;
  const arns = parseSecretArns(options.arns ?? env.APP_SECRET_ARNS);
  const result: AppSecretsLoadResult = {
    loaded: [],
    alreadySet: [],
    placeholders: [],
  };
  if (arns.length === 0) return result;

  const failures: { arn: string; reason: string }[] = [];
  const settled = await Promise.allSettled(arns.map(getSecret));

  settled.forEach((outcome, i) => {
    if (outcome.status === 'rejected') {
      failures.push({ arn: arns[i], reason: describeError(outcome.reason) });
      return;
    }
    for (const [name, value] of Object.entries(outcome.value)) {
      if (value === PLACEHOLDER_SECRET_VALUE || value === '') {
        result.placeholders.push(name);
      } else if (env[name] !== undefined && env[name] !== '') {
        result.alreadySet.push(name);
      } else {
        env[name] = value;
        result.loaded.push(name);
      }
    }
  });

  if (failures.length > 0) throw new AppSecretsError(failures);
  return result;
}
