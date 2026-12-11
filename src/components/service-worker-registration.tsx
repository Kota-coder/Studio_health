"use client";

import { useEffect } from 'react';

// Registers public/sw.js (the offline page, and the quick visit screen for camps) in production builds.
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js').catch(error => console.error('Service worker registration failed', error));
  }, []);
  return null;
}
