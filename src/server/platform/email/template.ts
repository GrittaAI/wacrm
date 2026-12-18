/**
 * Tiny email templates: a template is three functions of the same
 * params, so subject, HTML and plain-text parts can never drift apart
 * in what they're given. No templating engine; use `escapeHtml` for
 * every value that goes into the HTML part.
 */

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface EmailTemplate<P> {
  subject(params: P): string;
  html(params: P): string;
  text(params: P): string;
}

export function defineEmailTemplate<P>(
  template: EmailTemplate<P>
): EmailTemplate<P> {
  return template;
}

export function renderEmail<P>(
  template: EmailTemplate<P>,
  params: P
): RenderedEmail {
  return {
    // A subject is a header: a newline in it would end the header.
    subject: template
      .subject(params)
      .replace(/[\r\n]+/g, ' ')
      .trim(),
    html: template.html(params),
    text: template.text(params),
  };
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}
