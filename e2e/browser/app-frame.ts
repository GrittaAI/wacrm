import type { Page } from 'playwright';

/**
 * Helpers for the app frame (dashboard-shell.tsx): the frame is pinned to
 * the screen (fixed inset-0) and only <main> scrolls, so the document
 * itself never scrolls and never gets wider than the screen.
 */

/**
 * How far the screen's content runs past <main>'s width (> 0: the page
 * can be scrolled sideways). Also counts the document, in case anything
 * ever escapes the frame.
 */
export async function sidewaysOverflow(p: Page): Promise<{ main: number; document: number }> {
  return p.evaluate(() => {
    const main = document.querySelector('main');
    return {
      main: main ? main.scrollWidth - main.clientWidth : 0,
      document: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

/**
 * A screenshot of the whole screen, everything <main> scrolls through, not
 * only what fits on one screen. For the shot, <main> and the frame around
 * it are let go to their full content height (no pinning, no scroller),
 * so the document is as tall as the page; their own styles come back
 * straight after.
 */
export async function screenshotWholePage(p: Page, options: { path: string; animations?: 'disabled' | 'allow' }) {
  await p.evaluate(() => {
    const main = document.querySelector('main');
    if (!main) return;
    const touched: HTMLElement[] = [];
    const loosen = (el: HTMLElement, props: Record<string, string>) => {
      el.dataset.e2eStyle = el.getAttribute('style') ?? '';
      for (const [k, v] of Object.entries(props)) el.style.setProperty(k, v, 'important');
      touched.push(el);
    };
    const scrollTop = main.scrollTop;
    loosen(main, { overflow: 'visible', height: 'auto', 'min-height': '0', flex: 'none' });
    for (let el = main.parentElement; el && el !== document.body; el = el.parentElement) {
      loosen(el, { position: 'static', inset: 'auto', height: 'auto', 'min-height': '100vh', overflow: 'visible' });
    }
    (window as unknown as { __e2eWhole?: { scrollTop: number; touched: HTMLElement[] } }).__e2eWhole = { scrollTop, touched };
  });
  try {
    await p.screenshot({ path: options.path, animations: options.animations ?? 'disabled', fullPage: true });
  } finally {
    await p.evaluate(() => {
      const w = window as unknown as { __e2eWhole?: { scrollTop: number; touched: HTMLElement[] } };
      const saved = w.__e2eWhole;
      if (!saved) return;
      for (const el of saved.touched) {
        const style = el.dataset.e2eStyle ?? '';
        if (style) el.setAttribute('style', style);
        else el.removeAttribute('style');
        delete el.dataset.e2eStyle;
      }
      window.scrollTo(0, 0);
      const main = document.querySelector('main');
      if (main) main.scrollTop = saved.scrollTop;
      delete w.__e2eWhole;
    });
  }
}
