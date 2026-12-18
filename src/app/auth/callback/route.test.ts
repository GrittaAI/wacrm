import { describe, expect, it } from 'vitest';
import { GET } from './route';

// Since the move to Cognito (emailed codes, not links) this route only
// catches links from emails sent before the switch: none of them can
// mint a session any more, so each is redirected to a working step.

function request(query: string): Request {
  return new Request(`http://localhost:3000/auth/callback?${query}`);
}

describe('GET /auth/callback (legacy Supabase links)', () => {
  it('sends an old password-reset link to /forgot-password to request a code', async () => {
    const res = await GET(request('code=pkce-123&next=%2Freset-password'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/forgot-password');
  });

  it('sends an old confirmation link to /login with an explanation', async () => {
    const res = await GET(
      request('token_hash=th-1&type=signup&next=%2Fdashboard')
    );
    expect(res.headers.get('location')).toBe('/login?error=link_invalid');
  });

  it('keeps the expired reason Supabase reported', async () => {
    const res = await GET(
      request('error=access_denied&error_code=otp_expired&error_description=x')
    );
    expect(res.headers.get('location')).toBe('/login?error=link_expired');
  });

  it('ignores an off-origin next', async () => {
    const res = await GET(request('code=abc&next=%2F%2Fevil.example'));
    expect(res.headers.get('location')).toBe('/login?error=link_invalid');
  });

  it('emits a relative, uncacheable Location so it works behind a reverse proxy', async () => {
    const res = await GET(request(''));
    expect(res.headers.get('location')?.startsWith('/')).toBe(true);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});
