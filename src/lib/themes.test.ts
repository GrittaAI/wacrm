import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, STORAGE_KEY, THEMES, THEME_IDS } from "./themes";

const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");

describe("Pushup CRM theme", () => {
  it("is the default and is listed first", () => {
    expect(DEFAULT_THEME).toBe("pushup");
    expect(THEME_IDS[0]).toBe("pushup");
    expect(THEMES[0].id).toBe("pushup");
  });

  it("uses a new storage key, so browsers that saved the old violet default start on Pushup", () => {
    expect(STORAGE_KEY).toBe("pushup.theme");
  });

  it("is what :root falls back to before any theme is picked", () => {
    expect(css).toMatch(/:root,\s*html\[data-theme="pushup"\]\s*\{\s*--primary: #5bc6d4;/);
  });

  it("has a CSS block for every theme, and each picker swatch matches its --primary", () => {
    for (const t of THEMES) {
      const block = new RegExp(`html\\[data-theme="${t.id}"\\]\\s*\\{\\s*--primary: ([^;]+);`).exec(css);
      expect(block, t.id).not.toBeNull();
      expect(block![1].trim()).toBe(t.swatch);
    }
  });

  it("uses the pushup.grittaai.com dark ground and text", () => {
    const dark = /html\[data-mode="dark"\]\s*\{([^}]*)\}/.exec(css)![1];
    expect(dark).toContain("--background: #070a12;");
    expect(dark).toContain("--foreground: #f3efea;");
  });
});

describe("Pushup CRM name and theme text in every language", () => {
  const langs = ["en", "es", "ko", "pt"] as const;
  const read = (l: string) =>
    JSON.parse(readFileSync(join(__dirname, `../../messages/${l}.json`), "utf8"));

  it.each(langs)("%s: the theme picker has a name and tagline for every theme", (l) => {
    const themes = read(l).Settings.appearance.themes;
    for (const id of THEME_IDS) {
      expect(typeof themes[id]?.name, `${l} ${id}.name`).toBe("string");
      expect(typeof themes[id]?.tagline, `${l} ${id}.tagline`).toBe("string");
    }
    expect(themes.pushup.name).toBe("Pushup");
  });

  it.each(langs)("%s: the sidebar says Pushup CRM and no visible text uses the old name", (l) => {
    const raw = readFileSync(join(__dirname, `../../messages/${l}.json`), "utf8");
    expect(read(l).Sidebar.title).toBe("Pushup CRM");
    expect(raw).not.toMatch(/CRM Template|Plantilla de CRM|Modelo de CRM|CRM 템플릿/);
    // A bare "wacrm" is the old name; wacrm_/wacrm./wacrm: are internal ids.
    expect(raw).not.toMatch(/(?<![\w./:-])wacrm(?![\w:-]|\.\w)/);
  });
});

describe("light or dark choice", () => {
  it("keeps each person's light/dark choice, and new visitors start dark", async () => {
    const { MODE_STORAGE_KEY, DEFAULT_MODE } = await import("./themes");
    expect(MODE_STORAGE_KEY).toBe("wacrm.mode");
    expect(DEFAULT_MODE).toBe("dark");
  });

  it("has a light-mode Pushup accent that reads on white", () => {
    expect(css).toMatch(/html\[data-mode="light"\]\[data-theme="pushup"\]\s*\{\s*--primary: #0e7c8a;/);
  });
});
