import { useEffect } from 'react';
import { registerSW } from 'virtual:pwa-register';

const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes
const VISIBILITY_CHECK_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Télécharge et met en cache les mises à jour de l'application en arrière-plan
 * sans jamais recharger la fenêtre en cours. La nouvelle version s'active
 * naturellement lors de la prochaine ouverture de l'application.
 */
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

    let swRegistration: ServiceWorkerRegistration | undefined;
    let lastHiddenAt = 0;

    const checkForUpdateInBackground = () => {
      if (!swRegistration) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void swRegistration.update().catch(() => {});
    };

    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        swRegistration = registration;
      },
      onNeedRefresh() {
        // Ne pas appeler updateSW(true) ni window.location.reload() :
        // les nouveaux fichiers sont déjà téléchargés en arrière-plan et
        // s'activeront sans interrompre la fenêtre en cours.
      },
    });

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
