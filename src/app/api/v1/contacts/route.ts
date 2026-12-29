// ============================================================
// GET  /api/v1/contacts  — list contacts (scope: contacts:read)
// POST /api/v1/contacts  — create a contact  (scope: contacts:write)
//
// List is keyset-paginated (see src/lib/api/v1/pagination.ts) and
// supports `?search=` (name/phone) and `?tag=<tagId>` filters. Create
// is find-or-create by phone: an existing match returns 200 with
// `created: false`; a new row returns 201 with `created: true`.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  keysetFilter,
  buildPage,
  isUuid,
} from '@/lib/api/v1/pagination';
import {
  CONTACT_SELECT,
  serializeContact,
  findOrCreateContact,
  setContactTags,
  addContactTags,
  getContactById,
  resolveAuditUserId,
  ContactError,
  contactSearchFilter,
} from '@/lib/api/v1/contacts';
import { adoptHiddenContact } from '@/lib/contacts/adopt-hidden';
import { hiddenContacts } from '@/lib/inbox/chat-scope';
import { apiLeadSource } from '@/lib/lead-source/sources';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const { limit, cursor } = parseListParams(request);
    const url = new URL(request.url);
    const searchFilter = contactSearchFilter(url.searchParams.get('search') ?? '');
    const tag = url.searchParams.get('tag');
    if (tag && !isUuid(tag)) {
      return fail('bad_request', "'tag' must be a tag id (UUID)", 400);
    }

    // When filtering by tag, add an aliased INNER join on contact_tags
    // used purely for the WHERE — the parent is kept only if it has the
    // tag. The main `contact_tags(tags(*))` embed still returns the
    // contact's FULL tag set for serialization. This filters in one
    // bounded query (paged by limit+1) instead of pre-fetching an
    // unbounded id list into an `.in(...)`.
    const selectClause = tag
      ? `${CONTACT_SELECT}, tag_filter:contact_tags!inner(tag_id)`
      : CONTACT_SELECT;

    let query = ctx.supabase
      .from('contacts')
      .select(selectClause)
      .eq('account_id', ctx.accountId);

    if (searchFilter) {
      query = query.or(searchFilter);
    }

    if (tag) {
      query = query.eq('tag_filter.tag_id', tag);
    }

    query = query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);

    const kf = keysetFilter(cursor);
    if (kf) query = query.or(kf);

    const { data, error } = await query;
    if (error) {
      console.error('[api/v1/contacts] list error:', error);
      return fail('internal', 'Failed to list contacts', 500);
    }

    // Cast via unknown: the conditional `selectClause` (with the
    // tag_filter alias) is a runtime string, so supabase-js can't infer
    // a row type from it.
    const { items, nextCursor } = buildPage(
      (data ?? []) as unknown as Array<{ created_at: string; id: string }>,
      limit
    );
    // Leads-only mode: see the conversations list.
    const hidden = await hiddenContacts(ctx.supabase, ctx.accountId, items.map((r) => r.id), 'contacts');
    return okList(
      items.filter((r) => !hidden.has(r.id)).map((r) => serializeContact(r as Record<string, unknown>)),
      nextCursor
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    if (!phone) {
      return fail('bad_request', "'phone' is required", 400);
    }

    // Where the contact came from: the caller may say (lead_source);
    // otherwise "other" (migration 080, DECISIONS.md 2026-12-25).
    const source = apiLeadSource(body);
    if (!source.ok) {
      return fail('bad_request', source.message, 400);
    }

    const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId);

    const found = await findOrCreateContact(
      ctx.supabase,
      ctx.accountId,
      auditUserId,
      {
        phone,
        name: typeof body.name === 'string' ? body.name : undefined,
        email: typeof body.email === 'string' ? body.email : undefined,
        company: typeof body.company === 'string' ? body.company : undefined,
        leadSource: source.source,
        leadSourceDetail: source.detail,
      }
    );

    // Someone leads-only mode hides is added as if new (their number is all
    // the caller has; what they are called on WhatsApp isn't told).
    let { id, created } = found;
    if (!created && (await hiddenContacts(ctx.supabase, ctx.accountId, [id], 'contacts')).has(id)) {
      const { data: row } = await ctx.supabase.from('contacts').select('phone').eq('id', id).maybeSingle();
      const adopted = await adoptHiddenContact(
        ctx.supabase,
        ctx.accountId,
        {
          phone: (row?.phone as string | undefined) ?? phone,
          name: typeof body.name === 'string' ? body.name : null,
          email: typeof body.email === 'string' ? body.email : null,
          company: typeof body.company === 'string' ? body.company : null,
        },
        source.source === 'whatsapp' || source.source === 'meta_ad' ? 'manual' : source.source,
        auditUserId
      );
      if (!adopted) return fail('internal', 'Failed to create contact', 500);
      id = adopted;
      created = true;
    }

    if (Array.isArray(body.tags)) {
      const applyTags = created ? setContactTags : addContactTags;
      await applyTags(
        ctx.supabase,
        ctx.accountId,
        auditUserId,
        id,
        body.tags.filter((t): t is string => typeof t === 'string')
      );
    }

    const contact = await getContactById(ctx.supabase, ctx.accountId, id);
    return ok(contact, created ? 201 : 200);
  } catch (err) {
    if (err instanceof ContactError) {
      return fail(
        err.status === 400 ? 'bad_request' : 'internal',
        err.message,
        err.status
      );
    }
    return toApiErrorResponse(err);
  }
}
