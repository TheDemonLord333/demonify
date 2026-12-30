import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Demonify-Web unter https://demonify.thedemonlord333.me
 *   /          Musik-Webversion für alle Nutzer (index.html → src/player)
 *   /admin/    Verwaltung (admin/index.html → src/main.tsx), Einladungs- und Kontoseiten
 * Beide Einstiege teilen API-Client, Anmeldung und Komponenten (z. B. den Upload-Ablauf).
 */

// Entwicklung: Unterseiten der Verwaltung (/admin/…) liefern admin/index.html (in Produktion macht das Nginx)
const adminFallback = (): Plugin => ({
  name: 'demonify-admin-fallback',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const r = req as unknown as { url?: string };
      if (/^\/admin(\/[^.]*)?(\?.*)?$/.test(r.url ?? '')) r.url = '/admin/index.html';
      next();
    });
  },
});

export default defineConfig({
  base: '/',
  plugins: [react(), adminFallback()],
  server: {
    port: 5173,
    // API-Aufrufe und Domain-Zuordnungsdateien an das lokale Backend weiterleiten
    proxy: {
      '/api': { target: 'http://127.0.0.1:1340', changeOrigin: false },
      '/.well-known/apple-app-site-association': { target: 'http://127.0.0.1:1340' },
      '/.well-known/assetlinks.json': { target: 'http://127.0.0.1:1340' },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    assetsDir: 'assets',
    rollupOptions: { input: { main: 'index.html', admin: 'admin/index.html' } },
  },
});
