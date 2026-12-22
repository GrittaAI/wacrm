'use client';

import { useEffect, useRef, useState } from 'react';

// ============================================================
// Pushup opening screen: the same intro as the Pushup website.
// A night backdrop with a slow teal glow, the product name (here
// PUSHUP CRM) as the wordmark,
// "by Gritta AI", and a thin teal bar that fills as the app gets ready.
//
// It is server-rendered, so it paints with the first byte of HTML and
// covers the frame while the app's code starts. It shows once per
// browser session (the theme boot script in app/layout.tsx hides it on
// later page loads), never on in-app navigation, and lifts as soon as
// the app is interactive, after a short minimum so it never flickers.
// This is the default opening screen for every Pushup product.
// ============================================================

const SEEN_KEY = 'pushup:splash';
/** Shortest time the intro stays up from the start of the page load. */
const MIN_VISIBLE_MS = 650;
/** Matches the fade-out transition in globals.css. */
const FADE_MS = 700;

export function PushupSplash() {
  const barRef = useRef<HTMLElement>(null);
  const [phase, setPhase] = useState<'shown' | 'lifting' | 'gone'>('shown');

  useEffect(() => {
    // Already shown in this session: CSS hides it from the first frame;
    // take it out of the page as well.
    if (document.documentElement.dataset.splash === 'seen') {
      const frame = window.requestAnimationFrame(() => setPhase('gone'));
      return () => window.cancelAnimationFrame(frame);
    }
    try {
      window.sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      // Storage off: the intro simply shows again on the next load.
    }
    // The app is interactive now: fill the bar, then lift the veil.
    // The creep animation holds the bar's width, so freeze it where it
    // is, then let the width transition carry it to full.
    const bar = barRef.current;
    if (bar) {
      const current = getComputedStyle(bar).width;
      bar.style.animation = 'none';
      bar.style.width = current;
      void bar.offsetWidth;
      bar.style.width = '100%';
    }
    const wait = Math.max(250, MIN_VISIBLE_MS - performance.now());
    const lift = window.setTimeout(() => setPhase('lifting'), wait);
    const gone = window.setTimeout(() => {
      setPhase('gone');
      // Any later mount in this page (for example the app frame after
      // signing in) stays hidden by CSS from its first frame.
      document.documentElement.dataset.splash = 'seen';
    }, wait + FADE_MS);
    return () => {
      window.clearTimeout(lift);
      window.clearTimeout(gone);
    };
  }, []);

  if (phase === 'gone') return null;

  return (
    <div
      className={phase === 'lifting' ? 'pushup-splash done' : 'pushup-splash'}
      aria-hidden="true"
    >
      <div className="ps-inner">
        <div className="ps-mark">PUSHUP CRM</div>
        <div className="ps-by">by Gritta AI</div>
        <b className="ps-bar">
          <i ref={barRef} />
        </b>
      </div>
    </div>
  );
}
