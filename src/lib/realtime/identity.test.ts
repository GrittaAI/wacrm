import { afterEach, describe, expect, it, vi } from 'vitest';
import { base64UrlEncode } from './appsync-client';
import {
  getRealtimeIdentity,
  identityFromIdToken,
  onRealtimeIdentityChange,
  setRealtimeIdentityProvider,
} from './identity';

afterEach(() => setRealtimeIdentityProvider(null));

describe('realtime identity seam', () => {
  it('is null until the auth layer registers a provider', async () => {
    await expect(getRealtimeIdentity()).resolves.toBeNull();
    const identity = { sub: 's', idToken: 't' };
    setRealtimeIdentityProvider(async () => identity);
    await expect(getRealtimeIdentity()).resolves.toBe(identity);
  });

  it('notifies listeners when the provider changes', () => {
    const listener = vi.fn();
    const off = onRealtimeIdentityChange(listener);
    const provider = async () => null;
    setRealtimeIdentityProvider(provider);
    setRealtimeIdentityProvider(provider); // same one: no change
    setRealtimeIdentityProvider(null);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    setRealtimeIdentityProvider(provider);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('builds an identity from an ID token', () => {
    const token = `h.${base64UrlEncode(JSON.stringify({ sub: 'u-1' }))}.s`;
    expect(identityFromIdToken(token)).toEqual({ sub: 'u-1', idToken: token });
    expect(identityFromIdToken('nope')).toBeNull();
  });
});
