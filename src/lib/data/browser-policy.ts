// ============================================================
// What the browser may ask for through POST /api/data.
//
// Row-level security decides which rows a member reaches. This adds
// the second rule the role plan needs: secrets never reach a browser,
// whatever the member's role. Server code (API routes, webhooks,
// sending) reads these tables with its own clients and is unaffected.
//
//   - Tables that hold keys or secrets are not reachable at all; their
//     screens go through API routes that return only safe fields.
//   - whatsapp_config is readable, but only its non-secret columns,
//     and never written from the browser.
//   - No embed may reach a blocked table (or whatsapp_config) from
//     another table.
// ============================================================

import type { Filter, FilterNode, QueryAst, SelectItem } from './ast';

/** Tables the browser can't touch. Their API routes serve safe fields. */
export const BROWSER_BLOCKED_TABLES: ReadonlySet<string> = new Set([
  'api_keys',
  'webhook_endpoints',
  'ai_configs',
  'ai_knowledge_documents',
  'ai_knowledge_chunks',
  'ai_usage_log',
  'account_invitations',
  'audit_log',
  'push_subscriptions',
  'web_push_keys',
  'lead_sheets',
  'lead_sheet_rows',
]);

/** whatsapp_config columns a browser may read. */
export const WHATSAPP_CONFIG_SAFE_COLUMNS: ReadonlySet<string> = new Set([
  'id',
  'account_id',
  'user_id',
  'provider',
  'status',
  'phone_number_id',
  'waba_id',
  'waha_phone',
  'connected_at',
  'registered_at',
  'subscribed_apps_at',
  'last_registration_error',
  'mirror_inbound_media',
  'created_at',
  'updated_at',
]);

export class BrowserPolicyError extends Error {}

function checkSelect(items: SelectItem[] | undefined, table: string): void {
  if (!items) return;
  for (const item of items) {
    if (item.type === 'embed') {
      if (BROWSER_BLOCKED_TABLES.has(item.relation) || item.relation === 'whatsapp_config') {
        throw new BrowserPolicyError(`"${item.relation}" can't be embedded from the browser`);
      }
      checkSelect(item.select, item.relation);
      continue;
    }
    if (table !== 'whatsapp_config') continue;
    if (item.type === 'star') {
      throw new BrowserPolicyError('Name the whatsapp_config columns you need');
    }
    if (!WHATSAPP_CONFIG_SAFE_COLUMNS.has(item.column.name)) {
      throw new BrowserPolicyError(`whatsapp_config.${item.column.name} isn't readable from the browser`);
    }
  }
}

function checkFilterNode(node: FilterNode): void {
  if (node.type === 'cond') {
    if (!WHATSAPP_CONFIG_SAFE_COLUMNS.has(node.column.name)) {
      throw new BrowserPolicyError(`whatsapp_config.${node.column.name} can't be filtered on from the browser`);
    }
    return;
  }
  for (const child of node.items) checkFilterNode(child);
}

function checkRootFilters(filters: Filter[]): void {
  for (const f of filters) {
    if (f.path.length === 0) checkFilterNode(f.node);
  }
}

/**
 * Throws BrowserPolicyError when the browser may not run `ast`.
 * Call after validateAst, before executing.
 */
export function assertBrowserAllowed(ast: QueryAst): void {
  if (ast.kind !== 'rpc' && BROWSER_BLOCKED_TABLES.has(ast.target)) {
    throw new BrowserPolicyError(`"${ast.target}" isn't reachable from the browser`);
  }

  if (ast.kind !== 'rpc' && ast.target === 'whatsapp_config') {
    if (ast.kind !== 'select') {
      throw new BrowserPolicyError('WhatsApp settings change only through the WhatsApp settings screen');
    }
    if (!ast.select || ast.select.length === 0) {
      throw new BrowserPolicyError('Name the whatsapp_config columns you need');
    }
    checkRootFilters(ast.filters);
    for (const o of ast.order) {
      if (o.path.length === 0 && !WHATSAPP_CONFIG_SAFE_COLUMNS.has(o.column.name)) {
        throw new BrowserPolicyError(`whatsapp_config.${o.column.name} can't be ordered on from the browser`);
      }
    }
  }

  checkSelect(ast.select, ast.kind === 'rpc' ? '' : ast.target);
}
