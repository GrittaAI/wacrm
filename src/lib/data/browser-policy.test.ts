import { describe, expect, it, vi } from 'vitest'

import type { Executor, QueryAst } from './ast'
import { DataClient } from './builder'
import { BrowserPolicyError, assertBrowserAllowed } from './browser-policy'

/** Build the AST the browser client would send, without running it. */
async function astOf(build: (db: DataClient) => PromiseLike<unknown>): Promise<QueryAst> {
  const seen: QueryAst[] = []
  const executor: Executor = {
    execute: vi.fn(async (ast: QueryAst) => {
      seen.push(ast)
      return { data: [], error: null, count: null, status: 200, statusText: 'OK' }
    }),
  }
  await build(new DataClient(executor))
  return seen[0]
}

describe('assertBrowserAllowed', () => {
  it.each(['api_keys', 'webhook_endpoints', 'ai_configs', 'audit_log', 'account_invitations'])(
    'refuses any read of %s',
    async (table) => {
      const ast = await astOf((db) => db.from(table).select('id'))
      expect(() => assertBrowserAllowed(ast)).toThrow(BrowserPolicyError)
    },
  )

  it('refuses writes to a secret table', async () => {
    const ast = await astOf((db) => db.from('api_keys').delete().eq('id', 'x'))
    expect(() => assertBrowserAllowed(ast)).toThrow(BrowserPolicyError)
  })

  it('allows the safe WhatsApp columns', async () => {
    const ast = await astOf((db) => db.from('whatsapp_config').select('id, provider, status, waha_phone').eq('account_id', 'a'))
    expect(() => assertBrowserAllowed(ast)).not.toThrow()
  })

  it('refuses the WhatsApp secrets and a bare star', async () => {
    const token = await astOf((db) => db.from('whatsapp_config').select('id, access_token'))
    expect(() => assertBrowserAllowed(token)).toThrow(BrowserPolicyError)
    const star = await astOf((db) => db.from('whatsapp_config').select('*'))
    expect(() => assertBrowserAllowed(star)).toThrow(BrowserPolicyError)
  })

  it('refuses filtering on a WhatsApp secret (which would leak it a guess at a time)', async () => {
    const ast = await astOf((db) => db.from('whatsapp_config').select('id').eq('waha_api_key', 'guess'))
    expect(() => assertBrowserAllowed(ast)).toThrow(BrowserPolicyError)
  })

  it('refuses browser writes to WhatsApp settings', async () => {
    const ast = await astOf((db) => db.from('whatsapp_config').update({ status: 'disconnected' }).eq('id', 'x'))
    expect(() => assertBrowserAllowed(ast)).toThrow(BrowserPolicyError)
  })

  it('refuses reaching a secret table through an embed', async () => {
    const ast = await astOf((db) => db.from('contacts').select('id, whatsapp_config(access_token)'))
    expect(() => assertBrowserAllowed(ast)).toThrow(BrowserPolicyError)
  })

  it('leaves ordinary tables alone', async () => {
    const ast = await astOf((db) => db.from('contacts').select('id, name, contact_tags(tags(*))'))
    expect(() => assertBrowserAllowed(ast)).not.toThrow()
  })
})
