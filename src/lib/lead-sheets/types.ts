/** Shared by the server, the Settings card and the tests: no server code here. */

/** What a column of the sheet can be used for. */
export const SHEET_FIELDS = ['phone', 'name', 'email', 'ad', 'lead_id'] as const;
export type SheetField = (typeof SHEET_FIELDS)[number];

/** Heading of the column that holds each thing. */
export type SheetColumns = { phone: string } & Partial<Record<Exclude<SheetField, 'phone'>, string>>;

/** 'email': shared with our address. 'link': open to anyone with the link. */
export type SheetAccess = 'email' | 'link';

/**
 * Why a sheet can't be taken in (lead_sheets.error, words in
 * LeadSheets.errors). 'unavailable' is Google having a bad moment: never
 * saved, tried again at the next check.
 */
export const SHEET_ERRORS = ['not_shared', 'not_found', 'too_big', 'empty', 'no_phone_column', 'no_board', 'unavailable'] as const;
export type SheetError = (typeof SHEET_ERRORS)[number];

export class LeadSheetError extends Error {
  constructor(readonly code: SheetError, message?: string) {
    super(message ?? code);
    this.name = 'LeadSheetError';
  }
}

/** One connected sheet as Settings shows it. */
export interface LeadSheetView {
  id: string;
  title: string;
  url: string;
  access: SheetAccess;
  columns: SheetColumns;
  headings: string[] | null;
  default_country_code: string | null;
  pipeline_id: string | null;
  stage_id: string | null;
  error: SheetError | null;
  last_synced_at: string | null;
  added: number;
  bad_count: number;
  /** The first few rows whose number can't be used. */
  bad_rows: { row: number; name: string | null; phone: string | null }[];
}

export interface SheetPreview {
  spreadsheet_id: string;
  gid: number;
  title: string;
  access: SheetAccess;
  headings: string[];
  columns: Partial<Record<SheetField, string>>;
  rows: number;
}
