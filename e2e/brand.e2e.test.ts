import { describe, expect, it } from "vitest";
import { anonymous, createCoach } from "./session";

// What a visitor's browser gets: the name, the default theme and the icon.
describe("Pushup CRM name and look on the real build", () => {
  it("the sign-in page is titled Pushup CRM and boots the Pushup theme", async () => {
    const res = await anonymous("/login");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<title>[^<]*Pushup CRM[^<]*<\/title>/);
    // The card renders in the browser, so check the text it is built from.
    expect(html).toContain("Sign in to Pushup CRM");
    // The theme boot script ships JSON-escaped inside the page.
    expect(html).toMatch(/THEME_DEFAULT = \\?"pushup\\?"/);
    expect(html).toMatch(/THEME_KEY = \\?"pushup\.theme\\?"/);
    expect(html).toContain('data-theme="pushup"');
    expect(html).not.toContain("CRM Template for WhatsApp");
  });

  it("the favicon is a PNG", async () => {
    const res = await anonymous("/icon");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
  });

  it("a signed-in page carries the Pushup CRM name, not the old one", async () => {
    const coach = await createCoach("Brand Coach");
    const res = await coach.fetch("/check-ins");
    expect(res.status).toBe(200);
    const html = await res.text();
    // The sidebar draws in the browser; check the label it is drawn from,
    // not just the <title>. (How it looks is checked in a real browser.)
    expect(html).toMatch(/\\?"Sidebar\\?":\{\\?"title\\?":\\?"Pushup CRM\\?"/);
    expect(html).not.toContain("CRM Template for WhatsApp");
  });
});
