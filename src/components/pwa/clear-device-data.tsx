'use client';

import { useEffect } from 'react';
import { clearDeviceData } from '@/lib/pwa/device-data';

/**
 * Mounted on the sign-in screens. Whoever signs in next starts with a
 * clean device: no screens or profile left from the previous person.
 */
export function ClearDeviceData() {
  useEffect(() => {
    void clearDeviceData();
  }, []);
  return null;
}
