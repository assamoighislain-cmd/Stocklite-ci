import { useEffect } from 'react';
import { registerSW, type RegisterSWOptions } from 'virtual:pwa-register';

const UPDATE_CHECK_INTERVAL_MS = 60 * 1000; // 1 minute
const VISIBILITY_CHECK_THRESHOLD_MS = 15 * 1000; // 15 seconds

type SilentRegisterSWOptions = RegisterSWOptions & {
  /**
   * Intercepts vite-plugin-pwa's default `window.location.reload()` when a
   * newly activated Service Worker takes control.
   */
  onNeedReload?: () => void;
};

/**
 * Télécharge, active et met en cache les mises à jour de l'application
 * silencieusement en arrière-plan en temps réel, sans jamais recharger la page.
 */
export function usePwaUpdate() {
  useEffect(() => {
    let swRegistration: ServiceWorkerRegistration | undefined;
    let lastHiddenAt = 0;
    let lastCheckAt = 0;
    let disposed = false;

    const activateWaitingSilently = (registration?: ServiceWorkerRegistration) => {
      const waiting = registration?.waiting;
      if (waiting) {
        try {
          waiting.postMessage({ type: 'SKIP_WAITING' });
        } catch {
          // ignore postMessage errors
        }
      }
    };

    const checkForUpdateInBackground = (force = false) => {
      if (disposed || !swRegistration) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const now = Date.now();
      if (!force && now - lastCheckAt < 10_000) return;
      lastCheckAt = now;

      activateWaitingSilently(swRegistration);
      void swRegistration.update().catch(() => {});
    };

    const attachUpdateFoundListener = (registration?: ServiceWorkerRegistration) => {
      if (!registration) return;
      activateWaitingSilently(registration);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            activateWaitingSilently(registration);
          }
        });
      });
    };

    const options: SilentRegisterSWOptions = {
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        swRegistration = registration;
        attachUpdateFoundListener(registration);
        checkForUpdateInBackground(true);
      },
      onNeedRefresh() {
        // Active silencieusement le nouveau Service Worker sans recharger la page
        activateWaitingSilently(swRegistration);
      },
      onNeedReload() {
        // Ne jamais appeler window.location.reload() lors de l'activation du nouveau SW :
        // les nouveaux fichiers sont mis en cache et activés en arrière-plan sans couper la session.
      },
    };

    registerSW(options);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkForUpdateInBackground();
      }
    }, UPDATE_CHECK_INTERVAL_MS);

    const onOnline = () => {
      checkForUpdateInBackground(true);
    };

    const onFocus = () => {
      checkForUpdateInBackground();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAt = Date.now();
      } else if (
        document.visibilityState === 'visible' &&
        lastHiddenAt > 0 &&
        Date.now() - lastHiddenAt > VISIBILITY_CHECK_THRESHOLD_MS
      ) {
        checkForUpdateInBackground();
      }
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
}
