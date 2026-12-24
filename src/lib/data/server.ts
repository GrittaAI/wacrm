import 'server-only';

// Server entry points of the data client; see src/server/data.
export {
  createServerDataClient,
  createSystemDataClient,
  createTenantDataClient,
} from '@/server/data';
export type { DataClient } from './builder';
export type { SystemActor } from '@/server/data';
