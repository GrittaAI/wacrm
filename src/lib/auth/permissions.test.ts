import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { AccountRole } from './roles'
import {
  AREA_ROLES,
  ROUTE_AREAS,
  SETTINGS_SECTION_ROLES,
  assignableRoles,
  canDeleteRecords,
  canExportActivityLog,
  canInviteAs,
  canManageAiKey,
  canManageApiKeys,
  canManageMember,
  canManageWhatsAppConnection,
  canSeePath,
  canSeeSettingsSection,
  defaultSettingsSection,
} from './permissions'

const ROLES: AccountRole[] = ['owner', 'admin', 'agent', 'viewer']

describe('screen visibility', () => {
  it('lists a rule for every screen under (dashboard)', () => {
    const dir = join(process.cwd(), 'src', 'app', '(dashboard)')
    const screens = readdirSync(dir).filter((name) => statSync(join(dir, name)).isDirectory())
    const missing = screens.filter((name) => !(name in ROUTE_AREAS))
    expect(missing).toEqual([])
  })

  it('hides broadcasts, automations, flows and AI agents from agents and viewers', () => {
    for (const path of ['/broadcasts', '/broadcasts/new', '/automations', '/flows/abc', '/agents']) {
      expect(canSeePath('owner', path)).toBe(true)
      expect(canSeePath('admin', path)).toBe(true)
      expect(canSeePath('agent', path)).toBe(false)
      expect(canSeePath('viewer', path)).toBe(false)
    }
  })

  it('lets every role open the inbox, contacts and settings', () => {
    for (const role of ROLES) {
      for (const path of ['/inbox', '/contacts', '/settings?tab=profile', '/boards', '/boards?board=x', '/enquiries', '/pipelines']) {
        expect(canSeePath(role, path)).toBe(true)
      }
    }
  })

  it('shows nothing while the role is unknown', () => {
    expect(canSeePath(null, '/broadcasts')).toBe(false)
    expect(canSeePath(undefined, '/inbox')).toBe(false)
  })

  it('names roles that exist', () => {
    for (const roles of Object.values(AREA_ROLES)) {
      for (const r of roles) expect(ROLES).toContain(r)
    }
  })
})

describe('settings sections', () => {
  it('gives agents and viewers only their own sections', () => {
    for (const role of ['agent', 'viewer'] as const) {
      const visible = Object.keys(SETTINGS_SECTION_ROLES).filter((s) =>
        canSeeSettingsSection(role, s as keyof typeof SETTINGS_SECTION_ROLES),
      )
      expect(visible.sort()).toEqual(['appearance', 'profile', 'security'])
      expect(defaultSettingsSection(role)).toBe('profile')
    }
  })

  it('keeps API keys to the owner and the activity log to owners and admins', () => {
    expect(canSeeSettingsSection('owner', 'api')).toBe(true)
    expect(canSeeSettingsSection('admin', 'api')).toBe(false)
    expect(canSeeSettingsSection('admin', 'activity')).toBe(true)
    expect(canSeeSettingsSection('agent', 'activity')).toBe(false)
    expect(defaultSettingsSection('admin')).toBe('overview')
  })
})

describe('owner-only actions', () => {
  it.each([
    ['WhatsApp connection', canManageWhatsAppConnection],
    ['AI key', canManageAiKey],
    ['API keys', canManageApiKeys],
    ['activity log download', canExportActivityLog],
  ])('%s', (_label, can) => {
    expect(ROLES.filter((r) => can(r))).toEqual(['owner'])
  })

  it('lets only owners and admins delete records', () => {
    expect(ROLES.filter(canDeleteRecords)).toEqual(['owner', 'admin'])
  })
})

describe('team management', () => {
  it('lets owners hand out admin, agent and viewer, and admins only agent and viewer', () => {
    expect(assignableRoles('owner')).toEqual(['admin', 'agent', 'viewer'])
    expect(assignableRoles('admin')).toEqual(['agent', 'viewer'])
    expect(assignableRoles('agent')).toEqual([])
    expect(assignableRoles('viewer')).toEqual([])
  })

  it('stops an admin from inviting or promoting an admin', () => {
    expect(canInviteAs('admin', 'admin')).toBe(false)
    expect(canInviteAs('admin', 'agent')).toBe(true)
    expect(canInviteAs('owner', 'admin')).toBe(true)
    expect(canInviteAs('owner', 'owner')).toBe(false)
  })

  it('stops an admin from changing or removing another admin or the owner', () => {
    expect(canManageMember('admin', 'admin')).toBe(false)
    expect(canManageMember('admin', 'owner')).toBe(false)
    expect(canManageMember('admin', 'agent', 'viewer')).toBe(true)
    expect(canManageMember('admin', 'agent', 'admin')).toBe(false)
    expect(canManageMember('owner', 'admin', 'agent')).toBe(true)
    expect(canManageMember('owner', 'owner')).toBe(false)
  })
})
