import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

// Bloquea el zoom con pellizco en iOS, que ignora user-scalable=no.
for (const evento of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(evento, (e) => e.preventDefault(), { passive: false });
}

bootstrapApplication(App, appConfig).catch((err) => console.error(err));
