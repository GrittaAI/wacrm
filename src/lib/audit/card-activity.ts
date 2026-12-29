/**
 * A card's activity history (migration 078, card_activity): the rows the
 * database returns, turned into the lines the Activity tab shows.
 *
 * One row can hold several changes (the deal form saves the value and
 * the stage together), so a row becomes one line per change, each with
 * the filter chip it belongs to. The words are translated in the
 * component (Boards.activity.lines.<message>); this file only decides
 * what each line says and with which values, so it can be tested.
 *
 * To show a new kind of entry (lead source, part 5; calls, part 6): give
 * it a kind in card_activity_kinds (SQL), then a renderer below in
 * RENDERERS (by table) or in DEAL_FIELDS (a new deals column).
 */

export const CARD_ACTIVITY_FILTERS = ['all', 'stage', 'edit', 'note', 'call', 'message'] as const;
export type CardActivityFilter = (typeof CARD_ACTIVITY_FILTERS)[number];
export type LineKind = Exclude<CardActivityFilter, 'all'> | 'other';

/** Entries a page holds (card_activity's p_limit). */
export const CARD_ACTIVITY_PAGE = 50;

/** One row of card_activity. */
export interface CardActivityRow {
  entry_key: string;
  occurred_at: string;
  kinds: string[];
  action: string;
  record_table: string;
  record_id: string | null;
  record_label: string | null;
  /** field -> [before, after]; null on the side that doesn't exist. */
  changes: Record<string, unknown> | null;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  actor_kind: 'automation' | 'ai' | 'website_form' | 'google_sheet' | null;
  actor_label: string | null;
  extra: Record<string, unknown> | null;
}

export type ActorView =
  | { type: 'person'; name: string | null; role: string | null }
  | { type: 'automation'; name: string }
  | { type: 'ai' }
  | { type: 'website_form' }
  | { type: 'google_sheet' }
  | { type: 'system' }
  | { type: 'chat' };

export type LineIcon =
  | 'created'
  | 'move'
  | 'won'
  | 'lost'
  | 'reopen'
  | 'edit'
  | 'user'
  | 'note'
  | 'tag'
  | 'client'
  | 'message'
  | 'call'
  | 'deleted';

export interface ActivityLine {
  /** Unique on the screen: the entry's key and the change's place in it. */
  id: string;
  /** When it happened (ISO); for a chat day, its last message. */
  at: string;
  kind: LineKind;
  icon: LineIcon;
  actor: ActorView;
  /** Translation key under Boards.activity.lines. */
  message: string;
  values: Record<string, string | number>;
  /** Shown in a box under the line (a note's text). */
  detail?: string | null;
  /** A chat day: the chat to open. */
  chatId?: string;
}

/** What the lines need from the screen: names in the user's language. */
export interface DescribeContext {
  /** A stage, by what the row's extra says of it; undefined when it's gone. */
  stageName: (stage: { name: string; key: string | null } | undefined) => string;
  /** A deal amount in its currency, the app's way (₹1,20,000). */
  money: (value: number, currency: string) => string;
  /** The currency the card shows its value in now (dealCurrency). */
  currency: string;
  /** A lost reason's words (price, timing, ...). */
  lostReason: (reason: string) => string;
  /** A calendar date (YYYY-MM-DD). */
  date: (isoDate: string) => string;
  /** A clock time for an instant (4:12 PM). */
  time: (iso: string) => string;
  /** A coaching client's status (active, paused, ended...). */
  clientStatus: (status: string) => string;
  /** "Someone who left", for a person the account no longer has. */
  formerMember: string;
  /** "another contact", for a contact the caller can't see (or one that's gone). */
  otherContact: string;
  /** A lead source's words (WhatsApp, Meta ad, Added by hand...). */
  sourceName: (source: string) => string;
}

type Pair = [unknown, unknown];

function pairOf(changes: CardActivityRow['changes'], field: string): Pair | null {
  const v = changes?.[field];
  if (Array.isArray(v) && v.length === 2) return [v[0] ?? null, v[1] ?? null];
  return null;
}

function text(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

function mapOf(extra: CardActivityRow['extra'], key: string): Record<string, unknown> {
  const m = extra?.[key];
  return m && typeof m === 'object' && !Array.isArray(m) ? (m as Record<string, unknown>) : {};
}

/** Who did it, as the Activity tab names them. */
export function actorOf(row: CardActivityRow): ActorView {
  if (row.record_table === 'conversations' && row.action === 'messages') return { type: 'chat' };
  if (row.actor_user_id) return { type: 'person', name: row.actor_name, role: row.actor_role };
  if (row.actor_kind === 'automation') return { type: 'automation', name: row.actor_label || '' };
  if (row.actor_kind === 'ai') return { type: 'ai' };
  // The website form (migration 080): "Website form", not "System".
  if (row.actor_kind === 'website_form') return { type: 'website_form' };
  if (row.actor_kind === 'google_sheet') return { type: 'google_sheet' };
  return { type: 'system' };
}

/**
 * Where a card came from: a person adding it by hand, an automation, or
 * the system: from a Meta ad, a Meta lead form (part 7) or the website
 * form, as its lead source says (migration 080), or a WhatsApp enquiry
 * (a chat on it, open_enquiry_for_contact), or otherwise (an import).
 */
export function createdSource(
  row: CardActivityRow,
): 'whatsapp' | 'meta_ad' | 'meta_lead_form' | 'website' | 'automation' | 'hand' | 'system' {
  if (row.actor_user_id) return 'hand';
  if (row.actor_kind === 'automation') return 'automation';
  const source = pairOf(row.changes, 'lead_source')?.[1];
  if (source === 'meta_ad' || source === 'meta_lead_form' || source === 'website') return source;
  const conv = pairOf(row.changes, 'conversation_id');
  if (conv && conv[1]) return 'whatsapp';
  return 'system';
}

/**
 * A lead source change, on a card or its contact (both under Edits):
 * "set the lead source to Meta ad", "changed the lead source from
 * WhatsApp to Referral", or, when only its detail changed (a note, the
 * referring contact), "changed the lead source details".
 */
function leadSourceLines(row: CardActivityRow, ctx: DescribeContext, line: LineMaker): ActivityLine[] {
  const pair = pairOf(row.changes, 'lead_source');
  if (pair) {
    const [from, to] = pair;
    if (!to) return [];
    if (!from) return [line('edit', 'edit', 'leadSourceSet', { to: ctx.sourceName(text(to)) })];
    return [line('edit', 'edit', 'leadSourceChanged', { from: ctx.sourceName(text(from)), to: ctx.sourceName(text(to)) })];
  }
  if (pairOf(row.changes, 'lead_source_detail')) return [line('edit', 'edit', 'leadSourceDetailChanged')];
  return [];
}

type Renderer = (row: CardActivityRow, ctx: DescribeContext, line: LineMaker) => ActivityLine[];
type LineMaker = (
  kind: LineKind,
  icon: LineIcon,
  message: string,
  values?: Record<string, string | number>,
  detail?: string | null,
) => ActivityLine;

/** A person named by id (assignee, coach), from the row's extra.people. */
function personName(row: CardActivityRow, id: unknown, ctx: DescribeContext): string {
  if (!id) return '';
  const name = mapOf(row.extra, 'people')[String(id)];
  return typeof name === 'string' && name.trim() ? name : ctx.formerMember;
}

function stageOf(row: CardActivityRow, id: unknown, ctx: DescribeContext): string {
  const s = mapOf(row.extra, 'stages')[String(id)] as { name?: string; key?: string | null } | undefined;
  return ctx.stageName(s && typeof s.name === 'string' ? { name: s.name, key: s.key ?? null } : undefined);
}

/** What a status change says: won, lost, reopened, or nothing to show. */
function statusLine(row: CardActivityRow): 'won' | 'lost' | 'reopened' | null {
  const pair = pairOf(row.changes, 'status');
  if (!pair) return null;
  const [from, to] = pair;
  if (to === 'won') return 'won';
  if (to === 'lost') return 'lost';
  if (to === 'open' && (from === 'won' || from === 'lost')) return 'reopened';
  return null;
}

/**
 * A deal's fields, in the order their lines show inside one entry. Each
 * gives the lines for its [before, after].
 */
const DEAL_FIELDS: Array<{
  field: string;
  lines: (pair: Pair, row: CardActivityRow, ctx: DescribeContext, line: LineMaker) => ActivityLine[];
}> = [
  {
    field: 'stage_id',
    lines: ([from, to], row, ctx, line) =>
      // Won, lost or reopened in the same change: that line names the move.
      statusLine(row)
        ? []
        : [line('stage', 'move', 'stageMoved', { from: stageOf(row, from, ctx), to: stageOf(row, to, ctx) })],
  },
  {
    field: 'status',
    lines: (_pair, row, ctx, line) => {
      const status = statusLine(row);
      if (!status) return [];
      // The stage it left, when the same change moved it (one line, not
      // "moved the card from Replied to Won" and "marked the card won").
      const stage = pairOf(row.changes, 'stage_id');
      const from = stage && stage[0] ? stageOf(row, stage[0], ctx) : null;
      if (status === 'won') return [from ? line('stage', 'won', 'wonFrom', { from }) : line('stage', 'won', 'won')];
      if (status === 'lost') {
        const reason = pairOf(row.changes, 'lost_reason')?.[1];
        const values: Record<string, string> = {};
        if (reason) values.reason = ctx.lostReason(text(reason));
        if (from) values.from = from;
        const message = reason ? (from ? 'lostBecauseFrom' : 'lostBecause') : from ? 'lostFrom' : 'lost';
        return [line('stage', 'lost', message, values)];
      }
      if (stage && stage[0] && stage[1]) {
        return [line('stage', 'reopen', 'reopenedMoved', { from: stageOf(row, stage[0], ctx), to: stageOf(row, stage[1], ctx) })];
      }
      return [line('stage', 'reopen', 'reopened')];
    },
  },
  {
    field: 'value',
    lines: ([from, to], row, ctx, line) => {
      const cur = pairOf(row.changes, 'currency');
      const before = text(cur?.[0]) || ctx.currency;
      const after = text(cur?.[1]) || ctx.currency;
      return [line('edit', 'edit', 'valueChanged', { from: ctx.money(num(from), before), to: ctx.money(num(to), after) })];
    },
  },
  {
    field: 'currency',
    lines: ([from, to], row, _ctx, line) =>
      // With the value: the value's line already shows both currencies.
      pairOf(row.changes, 'value') || !from || !to ? [] : [line('edit', 'edit', 'currencyChanged', { from: text(from), to: text(to) })],
  },
  {
    field: 'title',
    lines: ([from, to], _row, _ctx, line) => [line('edit', 'edit', 'titleChanged', { from: text(from), to: text(to) })],
  },
  {
    field: 'assigned_to',
    lines: ([from, to], row, ctx, line) => {
      if (!to) return [line('edit', 'user', 'unassigned', { from: personName(row, from, ctx) })];
      if (!from) return [line('edit', 'user', 'assigned', { to: personName(row, to, ctx) })];
      return [line('edit', 'user', 'reassigned', { from: personName(row, from, ctx), to: personName(row, to, ctx) })];
    },
  },
  {
    field: 'expected_close_date',
    lines: ([from, to], _row, ctx, line) => {
      if (!to) return [line('edit', 'edit', 'closeDateCleared', { from: ctx.date(text(from)) })];
      if (!from) return [line('edit', 'edit', 'closeDateSet', { to: ctx.date(text(to)) })];
      return [line('edit', 'edit', 'closeDateChanged', { from: ctx.date(text(from)), to: ctx.date(text(to)) })];
    },
  },
  {
    field: 'lost_reason',
    lines: ([from, to], row, ctx, line) => {
      // With a move to Lost (or a reopen) the status line says it.
      if (pairOf(row.changes, 'status')) return [];
      if (!from && !to) return [];
      if (!from) return [line('edit', 'edit', 'lostReasonSet', { reason: ctx.lostReason(text(to)) })];
      if (!to) return [line('edit', 'edit', 'lostReasonCleared', { from: ctx.lostReason(text(from)) })];
      return [line('edit', 'edit', 'lostReasonChanged', { from: ctx.lostReason(text(from)), to: ctx.lostReason(text(to)) })];
    },
  },
  {
    field: 'contact_id',
    lines: ([from, to], row, ctx, line) => {
      // Only contacts the caller can see are named (extra.contacts).
      const names = mapOf(row.extra, 'contacts');
      const n = (id: unknown) => {
        const name = names[String(id)];
        return typeof name === 'string' && name.trim() ? name : ctx.otherContact;
      };
      if (!from && !to) return [];
      if (!from) return [line('edit', 'user', 'contactLinked', { to: n(to) })];
      if (!to) return [line('edit', 'user', 'contactUnlinked', { from: n(from) })];
      return [line('edit', 'user', 'contactChanged', { from: n(from), to: n(to) })];
    },
  },
  {
    field: 'pipeline_id',
    lines: ([from, to], row, _ctx, line) => {
      const names = mapOf(row.extra, 'boards');
      const n = (id: unknown) => (typeof names[String(id)] === 'string' ? (names[String(id)] as string) : '');
      return [line('edit', 'move', 'boardChanged', { from: n(from), to: n(to) })];
    },
  },
  {
    field: 'notes',
    lines: ([, to], _row, _ctx, line) =>
      to ? [line('note', 'note', 'cardNotesChanged', {}, text(to))] : [line('note', 'note', 'cardNotesCleared')],
  },
];

const RENDERERS: Record<string, Renderer> = {
  deals: (row, ctx, line) => {
    if (row.action === 'create') return [line('other', 'created', `created.${createdSource(row)}`)];
    if (row.action === 'delete') return [line('other', 'deleted', 'deleted')];
    if (row.action !== 'update') return [];
    const out: ActivityLine[] = [];
    for (const f of DEAL_FIELDS) {
      const pair = pairOf(row.changes, f.field);
      if (pair) out.push(...f.lines(pair, row, ctx, line));
    }
    out.push(...leadSourceLines(row, ctx, line));
    return out;
  },
  contacts: (row, ctx, line) => {
    if (row.action === 'tag_added') return [line('edit', 'tag', 'tagAdded', { tag: text(pairOf(row.changes, 'tag')?.[1]) })];
    if (row.action === 'tag_removed') return [line('edit', 'tag', 'tagRemoved', { tag: text(pairOf(row.changes, 'tag')?.[0]) })];
    if (row.action !== 'update') return [];
    const out: ActivityLine[] = [];
    for (const [field, message] of [
      ['name', 'nameChanged'],
      ['phone', 'phoneChanged'],
      ['email', 'emailChanged'],
    ] as const) {
      const pair = pairOf(row.changes, field);
      if (pair) out.push(line('edit', 'user', message, { from: text(pair[0]), to: text(pair[1]) }));
    }
    out.push(...leadSourceLines(row, ctx, line));
    return out;
  },
  contact_notes: (row, _ctx, line) => {
    const pair = pairOf(row.changes, 'note_text');
    if (row.action === 'create') return [line('note', 'note', 'noteAdded', {}, text(pair?.[1]) || row.record_label)];
    if (row.action === 'update') return [line('note', 'note', 'noteEdited', {}, text(pair?.[1]) || row.record_label)];
    if (row.action === 'delete') return [line('note', 'note', 'noteDeleted', {}, text(pair?.[0]) || row.record_label)];
    return [];
  },
  coaching_clients: (row, ctx, line) => {
    if (row.action === 'create') {
      const pkg = text(pairOf(row.changes, 'package_name')?.[1]) || row.record_label || '';
      return [line('edit', 'client', 'clientCreated', { package: pkg })];
    }
    if (row.action === 'delete') return [line('edit', 'client', 'clientRemoved')];
    if (row.action !== 'update') return [];
    const out: ActivityLine[] = [];
    const status = pairOf(row.changes, 'status');
    if (status) out.push(line('edit', 'client', 'clientStatus', { status: ctx.clientStatus(text(status[1])) }));
    const pkg = pairOf(row.changes, 'package_name');
    if (pkg) out.push(line('edit', 'client', 'clientPackage', { from: text(pkg[0]), to: text(pkg[1]) }));
    const coach = pairOf(row.changes, 'coach_user_id');
    if (coach) out.push(line('edit', 'client', 'clientCoach', { to: coach[1] ? personName(row, coach[1], ctx) : '' }));
    return out;
  },
  conversations: (row, ctx, line) => {
    if (row.action !== 'messages') return [];
    const x = row.extra ?? {};
    const by = typeof x.last_reply_by === 'string' ? x.last_reply_by : 'none';
    const at = typeof x.last_reply_at === 'string' ? x.last_reply_at : null;
    const l = line('message', 'message', 'chatDay', {
      count: num(x.count),
      by: at ? by : 'none',
      name: typeof x.last_reply_name === 'string' && x.last_reply_name ? x.last_reply_name : ctx.formerMember,
    });
    if (typeof x.conversation_id === 'string') l.chatId = x.conversation_id;
    return [l];
  },
  // Calls (part 6): the appointments table plugs in here.
  appointments: (row, _ctx, line) => [line('call', 'call', 'callEvent', { action: row.action })],
};

/** The lines one row of card_activity shows, in order. */
export function describeRow(row: CardActivityRow, ctx: DescribeContext): ActivityLine[] {
  const render = RENDERERS[row.record_table];
  if (!render) return [];
  const actor = actorOf(row);
  let i = 0;
  const line: LineMaker = (kind, icon, message, values = {}, detail = null) => ({
    id: `${row.entry_key}:${i++}`,
    at: row.occurred_at,
    kind,
    icon,
    actor,
    message,
    values,
    detail: detail ?? null,
  });
  return render(row, ctx, line);
}

function sameActor(a: CardActivityRow, b: CardActivityRow): boolean {
  return a.actor_user_id === b.actor_user_id && a.actor_kind === b.actor_kind && a.actor_label === b.actor_label;
}

/**
 * Card edits made in one go are one change: two updates of the card in
 * the same transaction (same instant, same actor, different fields, as
 * when a stage move and its status are saved one after the other) read
 * as one entry, so "moved to Won" and "marked won" become one line.
 * Rows arrive newest first; the merged entry keeps the newest key.
 */
export function foldRows(rows: readonly CardActivityRow[]): CardActivityRow[] {
  const out: CardActivityRow[] = [];
  for (const row of rows) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.record_table === 'deals' &&
      row.record_table === 'deals' &&
      prev.action === 'update' &&
      row.action === 'update' &&
      prev.record_id === row.record_id &&
      prev.occurred_at === row.occurred_at &&
      sameActor(prev, row) &&
      prev.changes &&
      row.changes &&
      !Object.keys(row.changes).some((k) => k in prev.changes!)
    ) {
      out[out.length - 1] = {
        ...prev,
        // The older row's changes first, so fields keep their usual order.
        changes: { ...row.changes, ...prev.changes },
        kinds: Array.from(new Set([...prev.kinds, ...row.kinds])),
        extra: mergeExtra(prev.extra, row.extra),
      };
      continue;
    }
    out.push(row);
  }
  return out;
}

function mergeExtra(a: CardActivityRow['extra'], b: CardActivityRow['extra']): CardActivityRow['extra'] {
  if (!a) return b;
  if (!b) return a;
  const merged: Record<string, unknown> = { ...b, ...a };
  for (const key of ['stages', 'people', 'boards', 'contacts']) {
    if (a[key] || b[key]) merged[key] = { ...mapOf(b, key), ...mapOf(a, key) };
  }
  return merged;
}

/** Every row's lines, newest first, keeping only those the filter shows. */
export function describeRows(rows: readonly CardActivityRow[], ctx: DescribeContext, filter: CardActivityFilter): ActivityLine[] {
  const out: ActivityLine[] = [];
  for (const row of foldRows(rows)) {
    for (const l of describeRow(row, ctx)) {
      if (filter === 'all' || l.kind === filter) out.push(l);
    }
  }
  return out;
}

/** The calendar day (YYYY-MM-DD) an instant falls on in a time zone. */
export function dayKey(iso: string, timeZone: string): string {
  const d = new Date(iso);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

export interface ActivityDay {
  day: string;
  lines: ActivityLine[];
}

/** Lines grouped by the day they happened on (in `timeZone`), newest day first, order kept. */
export function groupByDay(lines: readonly ActivityLine[], timeZone: string): ActivityDay[] {
  const out: ActivityDay[] = [];
  for (const l of lines) {
    const day = dayKey(l.at, timeZone);
    const last = out[out.length - 1];
    if (last && last.day === day) last.lines.push(l);
    else out.push({ day, lines: [l] });
  }
  return out;
}

/** Where the next page starts, or null when this page was the last. */
export function nextCursor(page: readonly CardActivityRow[], limit = CARD_ACTIVITY_PAGE): { at: string; key: string } | null {
  if (page.length < limit) return null;
  const last = page[page.length - 1];
  return { at: last.occurred_at, key: last.entry_key };
}

/** Adds a page to what's shown, dropping any entry already there. */
export function mergePages(shown: readonly CardActivityRow[], page: readonly CardActivityRow[]): CardActivityRow[] {
  const seen = new Set(shown.map((r) => r.entry_key));
  return [...shown, ...page.filter((r) => !seen.has(r.entry_key))];
}

/** The user's time zone, for the chat days; UTC when the browser has none. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
