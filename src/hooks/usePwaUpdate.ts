import { useEffect } from 'react';
import { registerSW } from 'virtual:pwa-register';

export function usePwaUpdate() {
  useEffect(() => {
    if (import.meta.env.DEV) {
      // En mode développement (aperçu Vite), désactive tout Service Worker dev-sw
      // susceptible d'intercepter ou de mettre en cache index.html.
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(registrations => {
          for (const reg of registrations) {
            void reg.unregister();
          }
        }).catch(() => {});
      }
      return;
    }
    registerSW({ immediate: true });
  }, []);
}
