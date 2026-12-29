import { describe, expect, it } from 'vitest';

import { guessColumns, headings, parseCsv, parseSheetLink, readLeads, sheetHash } from './parse';

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcd';

describe('parseSheetLink', () => {
  it('reads the sheet and tab from every shape Google gives', () => {
    expect(parseSheetLink(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=55#gid=55`)).toEqual({ spreadsheetId: ID, gid: 55 });
    expect(parseSheetLink(` https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing `)).toEqual({ spreadsheetId: ID, gid: -1 });
    expect(parseSheetLink(`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit#gid=7`)).toEqual({ spreadsheetId: ID, gid: 7 });
  });
  it('refuses anything that is not a Google Sheet', () => {
    for (const bad of [
      '', 'leads', `http://docs.google.com/spreadsheets/d/${ID}/edit`, `https://docs.google.com.evil.com/spreadsheets/d/${ID}/edit`,
      `https://evil.com/spreadsheets/d/${ID}`, `https://docs.google.com/document/d/${ID}/edit`, 'https://docs.google.com/spreadsheets/d/../x',
    ]) expect(parseSheetLink(bad), bad).toBeNull();
  });
});

describe('parseCsv', () => {
  it('keeps commas, quotes and line breaks inside quoted cells', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi""\nthere"\r\n,')).toEqual([['a', 'b'], ['x, y', 'say "hi"\nthere'], ['', '']]);
  });
});

const META = ['id', 'created_time', 'ad_id', 'ad_name', 'form_name', 'platform', 'what_is_your_goal?', 'full_name', 'phone_number', 'email'];

describe('guessColumns', () => {
  it("knows Meta's headings", () => {
    expect(guessColumns(META)).toEqual({ phone: 'phone_number', name: 'full_name', email: 'email', ad: 'ad_name', lead_id: 'id' });
  });
  it('knows a hand-made sheet', () => {
    expect(guessColumns(['Name', 'WhatsApp No', 'Email Address'])).toEqual({ phone: 'WhatsApp No', name: 'Name', email: 'Email Address' });
  });
});

describe('readLeads', () => {
  const columns = { phone: 'phone_number', name: 'full_name', email: 'email', ad: 'ad_name', lead_id: 'id' };
  it("takes Meta's rows in: prefixes off, answers as notes, bookkeeping left out", () => {
    const { leads, bad } = readLeads(
      [META, ['l:99', '2026-12-29', 'ag:1', 'Winter ad', 'F1', 'ig', 'Lose 5 kg', 'Asha  Rao', 'p:+919876543210', 'ASHA@X.COM'], ['', '']],
      columns, '91',
    )!;
    expect(bad).toEqual([]);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ key: 'id:99', row: 2, name: 'Asha Rao', email: 'asha@x.com', notes: 'what_is_your_goal?: Lose 5 kg' });
    expect(leads[0].phone.replace('+', '')).toBe('919876543210');
    expect(leads[0].detail).toMatchObject({ ad_name: 'Winter ad', form_name: 'F1' });
  });
  it('knows a row again by its number without an id, wherever it moves', () => {
    const c = { phone: 'Phone', name: 'Name' };
    const a = readLeads([['Name', 'Phone'], ['A', '98765 43210'], ['B', '98765 43211']], c, '91')!;
    const b = readLeads([['Phone', 'Name'], ['9876543211', 'B'], ['+91 98765 43210', 'A']], c, '91')!;
    expect(new Set(a.leads.map((l) => l.key))).toEqual(new Set(b.leads.map((l) => l.key)));
  });
  it('takes one of two rows with the same number, and lists the unusable ones', () => {
    const out = readLeads([['Phone'], ['9876543210'], ['98765 43210'], ['call me']], { phone: 'Phone' }, '91')!;
    expect(out.leads).toHaveLength(1);
    expect(out.bad).toMatchObject([{ row: 4, phone: 'call me' }]);
  });
  it('stops when the phone or id column is gone rather than guess', () => {
    expect(readLeads([['Name'], ['A']], { phone: 'Phone' }, null)).toBeNull();
    expect(readLeads([['Phone'], ['+919876543210']], { phone: 'Phone', lead_id: 'id' }, null)).toBeNull();
    expect(readLeads([], { phone: 'Phone' }, null)).toBeNull();
  });
  it('never halves an emoji or keeps a NUL, which the database refuses', () => {
    const long = `${'a'.repeat(119)}😀`;
    const [lead] = readLeads([['Phone', 'Name', 'ad name', 'Goal'], ['+919876543210', `${long}\0`, `${'b'.repeat(299)}😀`, `${'c'.repeat(2993)}😀`]],
      { phone: 'Phone', name: 'Name', ad: 'ad name' }, null)!.leads;
    expect(JSON.stringify(lead)).not.toMatch(/\\ud[89a-f]|\\u0000/i);
  });
  it('finds the headings under empty rows', () => {
    expect(headings([['', ''], [' Phone ', 'Phone', '']])).toEqual(['Phone']);
  });
});

it('sheetHash changes with any cell', () => {
  expect(sheetHash([['a']])).toBe(sheetHash([['a']]));
  expect(sheetHash([['a']])).not.toBe(sheetHash([['b']]));
});
