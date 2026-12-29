// Test-only, loaded with `node --require` into `next start` by the e2e
// setup: sends the Cognito JWKS download to the local fake (fake-aws.mjs)
// so the app verifies the tests' session tokens exactly as it verifies
// real ones. Nothing else is changed.
/* eslint-disable @typescript-eslint/no-require-imports -- a --require preload is CommonJS */
const http = require('node:http');
const https = require('node:https');
const { syncBuiltinESMExports } = require('node:module');

const fake = process.env.E2E_FAKE_AWS;
if (fake) {
  const original = https.request;
  https.request = function request(uri, opts, cb) {
    const href = typeof uri === 'string' ? uri : uri instanceof URL ? uri.href : '';
    if (/^https:\/\/cognito-idp\.[^/]+\.amazonaws\.com\/.+\/\.well-known\/jwks\.json$/.test(href)) {
      const local = new URL(new URL(href).pathname, fake);
      const rest = typeof opts === 'function' ? {} : { ...(opts ?? {}) };
      delete rest.agent;
      return http.request(local, rest, typeof opts === 'function' ? opts : cb);
    }
    return original.apply(this, arguments);
  };
  syncBuiltinESMExports();
}

// The S3 client calls <bucket>.localhost. Not every machine resolves names
// under .localhost, so answer them with the loopback address the fake is on.
if (fake) {
  const dns = require('node:dns');
  const lookup = dns.lookup;
  dns.lookup = function patched(host, ...rest) {
    return lookup.call(this, /\.localhost$/.test(String(host)) ? '127.0.0.1' : host, ...rest);
  };
  syncBuiltinESMExports();
}

// Nothing in an e2e run may reach Meta: answer every Graph API call here
// with the error Meta gives for a bad token, so sends fail the way they
// do when a coach's WhatsApp token has expired.
if (fake && typeof globalThis.fetch === 'function') {
  const realFetch = globalThis.fetch;
  globalThis.__e2eGraphCalls = 0;
  globalThis.fetch = function fetch(input) {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url ?? '';
    if (/^https:\/\/graph\.facebook\.com\//.test(href)) {
      globalThis.__e2eGraphCalls++;
      const body = JSON.stringify({ error: { message: 'Invalid OAuth access token (e2e)', type: 'OAuthException', code: 190 } });
      return Promise.resolve(new Response(body, { status: 401, headers: { 'content-type': 'application/json' } }));
    }
    // Google Sheets: a test's own stand-in on this port, else no answer.
    if (/^https:\/\/docs\.google\.com\//.test(href)) {
      const u = new URL(href);
      return realFetch.call(this, `http://127.0.0.1:4597${u.pathname}${u.search}`, arguments[1]);
    }
    return realFetch.apply(this, arguments);
  };
}
