import { useEffect } from 'react';
import { registerSW, type RegisterSWOptions } from 'virtual:pwa-register';

const UPDATE_CHECK_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
const VISIBILITY_CHECK_THRESHOLD_MS = 30 * 1000; // 30 seconds

type SilentRegisterSWOptions = RegisterSWOptions & {
  /**
   * Intercepts vite-plugin-pwa's default `window.location.reload()` when a
   * newly activated Service Worker takes control.
   */
  onNeedReload?: () => void;
};

/**
 * Télécharge, active et met en cache les mises à jour de l'application
 * silencieusement en arrière-plan sans jamais recharger la page en cours.
 */
export function usePwaUpdate() {
  useEffect(() => {
    let swRegistration: ServiceWorkerRegistration | undefined;
    let lastHiddenAt = 0;

    const checkForUpdateInBackground = () => {
      if (!swRegistration) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void swRegistration.update().catch(() => {});
    };

    const options: SilentRegisterSWOptions = {
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        swRegistration = registration;
        // Vérification immédiate en arrière-plan au démarrage
        checkForUpdateInBackground();
      },
      onNeedRefresh() {
        // Mise à jour gérée silencieusement en arrière-plan sans recharger la page
      },
      onNeedReload() {
        // Ne jamais appeler window.location.reload() lors de l'activation du nouveau SW :
        // les nouveaux fichiers sont déjà en cache et s'appliquent sans couper la session.
      },
    };

    registerSW(options);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkForUpdateInBackground();
      }
    }, UPDATE_CHECK_INTERVAL_MS);

    const onOnline = () => {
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
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
}
