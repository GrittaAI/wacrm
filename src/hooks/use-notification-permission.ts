'use client';

import { useSyncExternalStore } from 'react';
import {
  PERMISSION_CHANGE_EVENT,
  currentPermission,
  type PermissionState,
} from '@/lib/notifications/push-client';

// `Notification.permission` has no change event of its own everywhere.
// Re-read it when the tab comes back (the person may have changed the
// site setting), after our own request, and on the Permissions API's
// change event where the browser has one.
function subscribe(onChange: () => void): () => void {
  window.addEventListener('focus', onChange);
  document.addEventListener('visibilitychange', onChange);
  window.addEventListener(PERMISSION_CHANGE_EVENT, onChange);
  let status: PermissionStatus | null = null;
  let cancelled = false;
  navigator.permissions
    ?.query({ name: 'notifications' as PermissionName })
    .then((s) => {
      if (cancelled) return;
      status = s;
      s.addEventListener('change', onChange);
    })
    .catch(() => undefined);
  return () => {
    cancelled = true;
    window.removeEventListener('focus', onChange);
    document.removeEventListener('visibilitychange', onChange);
    window.removeEventListener(PERMISSION_CHANGE_EVENT, onChange);
    status?.removeEventListener('change', onChange);
  };
}

const serverSnapshot = (): PermissionState => 'unsupported';

/** The browser's notification permission, kept current. */
export function useNotificationPermission(): PermissionState {
  return useSyncExternalStore(subscribe, currentPermission, serverSnapshot);
}
