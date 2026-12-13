import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';

/** No router (screens are a signal) and no service worker: the desktop app is offline by nature. */
export const appConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners()],
};
