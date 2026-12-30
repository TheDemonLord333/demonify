import type { FastifyInstance } from 'fastify';

/** Inhaltsrouten, die App und Web gemeinsam verwenden (teilbare Links) */
export const SHARE_PATHS = ['/track/*', '/album/*', '/playlist/*', '/artist/*'];

/**
 * Domain-Zuordnungsdateien für iOS Universal Links und Android App Links.
 * Werte kommen aus der Server-Konfiguration (APPLE_APP_IDS, ANDROID_PACKAGE, ANDROID_CERT_SHA256).
 * Nginx leitet genau diese beiden Pfade an das Backend weiter; sie müssen per HTTPS ohne Weiterleitung erreichbar sein.
 */
export default async function wellKnownRoutes(app: FastifyInstance) {
  const cfg = app.config;

  app.get('/.well-known/apple-app-site-association', { schema: { hide: true } }, async (_req, reply) => {
    reply.header('content-type', 'application/json').header('cache-control', 'public, max-age=3600');
    return {
      applinks: {
        details: [
          {
            appIDs: cfg.APPLE_APP_IDS,
            components: [
              ...['/api/*', '/admin/*'].map((p) => ({ '/': p, exclude: true })),
              ...SHARE_PATHS.map((p) => ({ '/': p })),
            ],
          },
        ],
      },
    };
  });

  app.get('/.well-known/assetlinks.json', { schema: { hide: true } }, async (_req, reply) => {
    reply.header('content-type', 'application/json').header('cache-control', 'public, max-age=3600');
    if (!cfg.ANDROID_CERT_SHA256.length) return [];
    return [
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: cfg.ANDROID_PACKAGE, sha256_cert_fingerprints: cfg.ANDROID_CERT_SHA256 },
      },
    ];
  });
}
