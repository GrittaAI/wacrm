import {
  subFromToken,
  type IdentityProvider,
  type RealtimeIdentity,
} from './appsync-client';

/**
 * The seam between realtime and auth. The browser's realtime client
 * needs exactly two things from the signed-in session: the user's
 * Cognito `sub` (it names their channels) and a current ID token (it
 * authorizes the subscription). The auth layer registers a provider
 * here once it knows the session; realtime never imports auth code.
 *
 *   // in the Cognito auth provider, on sign-in / token refresh:
 *   setRealtimeIdentityProvider(async () => {
 *     const idToken = await getFreshIdToken(); // null when signed out
 *     return idToken ? identityFromIdToken(idToken) : null;
 *   });
 *   // on sign-out:
 *   setRealtimeIdentityProvider(null);
 *
 * Registering (or clearing) a provider makes an open connection start
 * over with the new identity, so a user switch never keeps listening
 * on the previous user's channels.
 */

export type { IdentityProvider, RealtimeIdentity };

let provider: IdentityProvider | null = null;
const listeners = new Set<() => void>();

export function setRealtimeIdentityProvider(
  next: IdentityProvider | null
): void {
  if (next === provider) return;
  provider = next;
  for (const listener of [...listeners]) listener();
}

/** The current identity, or null while signed out / not registered. */
export async function getRealtimeIdentity(): Promise<RealtimeIdentity | null> {
  return provider ? provider() : null;
}

/** Called whenever the provider is replaced. Returns the unsubscribe. */
export function onRealtimeIdentityChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Build the identity from a Cognito ID token alone, reading `sub` from
 * its claims. The server verifies tokens; this only decodes.
 */
export function identityFromIdToken(idToken: string): RealtimeIdentity | null {
  const sub = subFromToken(idToken);
  return sub ? { sub, idToken } : null;
}
