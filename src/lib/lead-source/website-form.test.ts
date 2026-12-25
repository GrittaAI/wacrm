import { describe, expect, it } from 'vitest';

import {
  buildFormSnippet,
  formEndpoint,
  HONEYPOT_FIELD,
  normalizeFormPhone,
  originAllowed,
  parseOriginList,
  parseSubmission,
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
        page_url: 'https://coach.com/join?utm_source=ig',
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

  it('reports a bad phone and a bad email', () => {
    expect(parseSubmission({ phone: 'abc', email: 'nope' }, '91')).toEqual({ kind: 'invalid', errors: ['phone', 'email'] });
  });
});

describe('origins', () => {
  it('allows any site when the list is empty', () => {
    expect(originAllowed(null, [])).toBe(true);
    expect(originAllowed('https://x.com', [])).toBe(true);
  });

  it('allows only listed sites otherwise', () => {
    expect(originAllowed('https://Coach.com', ['https://coach.com/'])).toBe(true);
    expect(originAllowed('https://evil.com', ['https://coach.com'])).toBe(false);
    expect(originAllowed(null, ['https://coach.com'])).toBe(false);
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
    expect(html).toContain("data.set('page_url', location.href)");
    expect(html).toContain('document.referrer');
    // Form-encoded, so no CORS preflight.
    expect(html).toContain("fetch(form.action, { method: 'POST', body: data })");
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
      },
    });
    expect(html).toContain('placeholder="Nome &quot;completo&quot;"');
    expect(html).toContain('placeholder="&lt;b&gt;WhatsApp&lt;/b&gt;"');
    expect(html).not.toContain("</script><script>alert('x')");
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });
});
