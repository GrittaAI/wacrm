import { describe, expect, it } from 'vitest';

import {
  buildFormSnippet,
  formEndpoint,
  HONEYPOT_FIELD,
  normalizeFormPhone,
  originAllowed,
  mergeSiteEdits,
  parseOriginList,
  refusedSite,
  parseSubmission,
  webAddress,
} from './website-form';

describe('normalizeFormPhone', () => {
  it('keeps a number typed with its country code', () => {
    expect(normalizeFormPhone('+91 98765 43210', '1')).toBe('919876543210');
    expect(normalizeFormPhone('0091-98765-43210', null)).toBe('919876543210');
  });

  it("adds the account's country code to a national number", () => {
    expect(normalizeFormPhone('98765 43210', '91')).toBe('919876543210');
    expect(normalizeFormPhone('098765 43210', '91')).toBe('919876543210');
    expect(normalizeFormPhone('(415) 555-1212', '1')).toBe('14155551212');
  });

  it('takes digits that already start with the country code as international', () => {
    expect(normalizeFormPhone('919876543210', '91')).toBe('919876543210');
    expect(normalizeFormPhone('14155551212', '1')).toBe('14155551212');
  });

  it('refuses junk, and a national number with no country code to add', () => {
    expect(normalizeFormPhone('call me', '91')).toBeNull();
    expect(normalizeFormPhone('', '91')).toBeNull();
    expect(normalizeFormPhone('12345', '91')).toBeNull();
    expect(normalizeFormPhone('9876543210', null)).toBeNull();
    expect(normalizeFormPhone(42, '91')).toBeNull();
  });
});

describe('parseSubmission', () => {
  it('reads a full submission with utm tags and page', () => {
    const r = parseSubmission(
      {
        name: '  Asha   Rao ',
        phone: '98765 43210',
        email: 'Asha@Example.com',
        message: 'Hi,\r\nI want to lose 5 kg',
        page_url: 'https://coach.com/join?utm_source=ig&token=secret&email=a%40b.com#top',
        referrer: 'javascript:alert(1)',
        utm_source: 'instagram',
        utm_campaign: 'newyear',
        utm_unknown: 'x',
      },
      '91',
    );
    expect(r).toEqual({
      kind: 'ok',
      value: {
        name: 'Asha Rao',
        phone: '919876543210',
        email: 'asha@example.com',
        message: 'Hi,\nI want to lose 5 kg',
        // The page keeps only its utm tags: no token, no email, no fragment.
        detail: { page_url: 'https://coach.com/join?utm_source=ig', utm_source: 'instagram', utm_campaign: 'newyear' },
      },
    });
  });

  it('uses the phone as the name when none is given', () => {
    const r = parseSubmission({ phone: '+14155551212' }, null);
    expect(r.kind === 'ok' && r.value.name).toBe('+14155551212');
  });

  it('treats a filled honeypot as spam', () => {
    expect(parseSubmission({ phone: '+14155551212', [HONEYPOT_FIELD]: 'http://spam' }, null)).toEqual({ kind: 'spam' });
  });

  it("names the honeypot so autofill leaves it alone (round 1's company_site was filled for real people)", () => {
    expect(HONEYPOT_FIELD).not.toMatch(/company|site|url|web|mail|name|phone|address|org/i);
    // The old name is now just an unknown field, not a bot.
    expect(parseSubmission({ phone: '+14155551212', company_site: 'Acme' }, null).kind).toBe('ok');
  });

  it('reports a bad phone and a bad email', () => {
    expect(parseSubmission({ phone: 'abc', email: 'nope' }, '91')).toEqual({ kind: 'invalid', errors: ['phone', 'email'] });
  });
});

describe('webAddress', () => {
  it('keeps only utm tags of the query, and no fragment or sign-in', () => {
    expect(webAddress('https://u:p@coach.com/a?utm_medium=cpc&q=abs&UTM_Source=fb#x')).toBe(
      'https://coach.com/a?utm_medium=cpc&utm_source=fb',
    );
    expect(webAddress('https://coach.com/?session=1')).toBe('https://coach.com/');
    expect(webAddress('ftp://coach.com/')).toBeUndefined();
  });
});

describe('origins', () => {
  it('allows no site when the list is empty (the form is off until one is added)', () => {
    expect(originAllowed(null, [])).toBe(false);
    expect(originAllowed('https://x.com', [])).toBe(false);
  });

  it('allows only listed sites otherwise', () => {
    expect(originAllowed('https://Coach.com', ['https://coach.com/'])).toBe(true);
    expect(originAllowed('https://evil.com', ['https://coach.com'])).toBe(false);
    expect(originAllowed(null, ['https://coach.com'])).toBe(false);
  });

  it('treats www and the bare domain as one site, either way round', () => {
    expect(originAllowed('https://www.coach.com', ['https://coach.com'])).toBe(true);
    expect(originAllowed('https://coach.com', ['https://www.coach.com'])).toBe(true);
    expect(originAllowed('https://shop.coach.com', ['https://coach.com'])).toBe(false);
    expect(originAllowed('http://coach.com', ['https://coach.com'])).toBe(false);
    expect(originAllowed('https://wwwcoach.com', ['https://coach.com'])).toBe(false);
  });

  it('keeps only a plain site as the refused one to show', () => {
    expect(refusedSite('https://Coach.filesusr.com/')).toBe('https://coach.filesusr.com');
    expect(refusedSite('null')).toBeNull();
    expect(refusedSite(null)).toBeNull();
    expect(refusedSite('https://coach.com/path')).toBeNull();
  });

  it('parses what a person types', () => {
    expect(parseOriginList('coach.com, https://www.coach.com/join\nhttp://localhost:3000 nonsense')).toEqual({
      origins: ['https://coach.com', 'https://www.coach.com', 'http://localhost:3000'],
      invalid: ['nonsense'],
    });
  });
});

describe('buildFormSnippet', () => {
  const endpoint = formEndpoint('https://crm.grittaai.com/', 'wf_0123456789abcdef0123456789abcdef');

  it('posts to the form endpoint with every field and the honeypot', () => {
    expect(endpoint).toBe('https://crm.grittaai.com/api/forms/wf_0123456789abcdef0123456789abcdef');
    const html = buildFormSnippet({ endpoint });
    expect(html).toContain(`action="${endpoint}"`);
    for (const name of ['name', 'phone', 'email', 'message', HONEYPOT_FIELD]) {
      expect(html).toContain(`name="${name}"`);
    }
    expect(html).toContain('utm_campaign');
    // The page without its query: only utm tags are sent, as fields.
    expect(html).toContain("data.set('page_url', location.origin + location.pathname)");
    expect(html).toContain('document.referrer');
    // Form-encoded, so no CORS preflight.
    expect(html).toContain("fetch(form.action, { method: 'POST', body: data })");
  });

  it('hides the honeypot from people, screen readers, the keyboard and autofill', () => {
    const html = buildFormSnippet({ endpoint });
    const trap = new RegExp(`<div aria-hidden="true" style="position:absolute;left:-10000px[^"]*">\\s*<input name="${HONEYPOT_FIELD}"[^>]*>`);
    expect(html).toMatch(trap);
    const input = html.match(new RegExp(`<input name="${HONEYPOT_FIELD}"[^>]*>`))![0];
    expect(input).toContain('tabindex="-1"');
    expect(input).toContain('autocomplete="off"');
    expect(input).toContain('data-1p-ignore');
  });

  it("finds its forms without document.currentScript, and wires each once", () => {
    const html = buildFormSnippet({ endpoint });
    expect(html).not.toContain('currentScript');
    expect(html).toContain('data-pushup-form');
    expect(html).toContain("document.querySelectorAll('form[data-pushup-form]')");
    expect(html).toContain("form.getAttribute('data-pushup-ready')");
  });

  it('escapes translated labels in HTML and script', () => {
    const html = buildFormSnippet({
      endpoint,
      labels: {
        name: 'Nome "completo"',
        phone: '<b>WhatsApp</b>',
        email: 'E-mail',
        message: 'Mensagem',
        send: 'Enviar',
        sending: 'Enviando…',
        thanks: "Obrigado! </script><script>alert('x')",
        failed: 'Erro',
        badPhone: 'Confira o "número"',
        badEmail: 'Confira o e-mail </script>',
        alreadyReceived: 'Já recebemos </script>',
        busy: 'Agora não',
      },
    });
    expect(html).toContain('placeholder="Nome &quot;completo&quot;"');
    expect(html).toContain('placeholder="&lt;b&gt;WhatsApp&lt;/b&gt;"');
    expect(html).not.toContain("</script><script>alert('x')");
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).toContain('"Confira o \\"número\\""');
  });

  it("names the field to fix from the endpoint's 400 answer", () => {
    const html = buildFormSnippet({ endpoint });
    expect(html).toContain("f.indexOf('phone') >= 0 ? \"Please check your WhatsApp number.\"");
    expect(html).toContain("f.indexOf('email') >= 0 ? \"Please check your email address.\"");
  });

  it("round 4: a 429 says their messages are in, or that it's busy, and never calls them a new lead", () => {
    const html = buildFormSnippet({ endpoint });
    expect(html).toContain("r.status === 429");
    expect(html).toContain("b.reason === 'person' ? \"We've already got your messages. Please message us on WhatsApp or try again later.\"");
    expect(html).toContain(": \"We can't take more messages right now. Please message us on WhatsApp or try again later.\"");
    expect(html.toLowerCase()).not.toContain('new lead');
  });
});

describe('mergeSiteEdits (round 5)', () => {
  it("puts a person's additions and removals on the list as it is now, keeping what others saved", () => {
    const loaded = ['https://a.com', 'https://b.com'];
    // The person added c and removed b; someone else added d meanwhile.
    expect(mergeSiteEdits(loaded, ['https://a.com', 'https://c.com'], ['https://a.com', 'https://b.com', 'https://d.com'])).toEqual([
      'https://a.com',
      'https://d.com',
      'https://c.com',
    ]);
    // No edit: the current list as it is.
    expect(mergeSiteEdits(loaded, loaded, ['https://d.com'])).toEqual(['https://d.com']);
    // An addition someone else already saved isn't doubled.
    expect(mergeSiteEdits([], ['https://d.com'], ['https://d.com'])).toEqual(['https://d.com']);
  });
});
