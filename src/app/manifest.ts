import type { MetadataRoute } from 'next';

// Makes Pushup CRM installable on phones, tablets and computers. Opens
// straight into the app, in its own window, on the brand night colour
// (the same colour as the opening animation, so there is no flash).
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/dashboard',
    name: 'Pushup CRM',
    short_name: 'Pushup',
    description: 'Pushup CRM by Gritta AI',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    display_override: ['window-controls-overlay', 'standalone'],
    orientation: 'any',
    background_color: '#070a12',
    theme_color: '#070a12',
    categories: ['business', 'productivity'],
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Inbox',
        url: '/inbox',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
      },
      {
        name: 'Contacts',
        url: '/contacts',
        icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }],
      },
    ],
  };
}
