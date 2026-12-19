import 'server-only';

/**
 * Secrets module: loads app secrets from AWS Secrets Manager into
 * `process.env` at server start, so nobody has to copy generated
 * secret values into the hosting console.
 *
 *   loadAppSecretsIntoEnv()   read every secret in APP_SECRET_ARNS once
 *
 * Each secret is a JSON object of ENV_NAME -> string value. A variable
 * that is already set in the environment wins. Called from
 * `src/instrumentation.ts`; feature code keeps reading `process.env`.
 */
export {
  AppSecretsError,
  PLACEHOLDER_SECRET_VALUE,
  loadAppSecretsIntoEnv,
} from './secrets-manager';
export type {
  AppSecretsLoadResult,
  LoadAppSecretsOptions,
} from './secrets-manager';
