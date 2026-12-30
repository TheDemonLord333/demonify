import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../plugins/auth.js';
import { ApiError, badRequest, conflict, isUniqueViolation, notFound } from '../lib/errors.js';
import { escapeLike, nameKey, normalizeQuery, searchText } from '../lib/normalize.js';
import { validateArtistName } from '../services/catalog.js';
import { artistDeletePreview, deleteArtist, deleteRelease } from '../services/cleanup.js';
import { releaseInclude, toArtistDto, toReleaseDto } from '../services/dto.js';
import type { CommitInput } from '../services/commit.js';
import { registerUploadRoutes } from './admin/uploads.js';
import { page, paging } from './catalog.js';

/**
 * Künstlerbereich („Studio“) für alle angemeldeten Nutzer:
 * - höchstens ein eigener Account-Künstler pro Konto (DB: Artist.ownerUserId UNIQUE)
 * - Upload/Veröffentlichung ausschließlich für den eigenen Künstler; der Hauptkünstler ist fest
 * - Löschen des eigenen Künstlers bzw. eigener Veröffentlichungen über die vorhandene Löschlogik
 * Admins behalten zusätzlich die katalogweite Verwaltung unter /admin.
 */
export default async function studioRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const cfg = app.config;
  app.addHook('onRequest', app.requireUser);
  const idParam = z.object({ id: z.uuid() });

  async function ownArtist(req: FastifyRequest) {
    return app.db.artist.findUnique({ where: { ownerUserId: authOf(req).userId } });
  }
  async function requireOwnArtist(req: FastifyRequest) {
    const a = await ownArtist(req);
    if (!a) throw new ApiError(404, 'NO_OWN_ARTIST', 'Du hast noch keinen eigenen Künstler. Lege zuerst einen an.');
    return a;
  }
  async function ownRelease(req: FastifyRequest, releaseId: string) {
    const a = await requireOwnArtist(req);
    const r = await app.db.release.findUnique({ where: { id: releaseId } });
    // Fremde Veröffentlichungen erscheinen als „nicht gefunden“ (keine Rückschlüsse)
    if (!r || r.albumArtistId !== a.id) throw notFound('Veröffentlichung nicht gefunden.');
    return { artist: a, release: r };
  }

  app.get('/', { schema: { tags: ['Künstlerbereich'] } }, async (req) => {
    const a = await ownArtist(req);
    if (!a) return { artist: null, releases: [], trackCount: 0 };
    const [releases, trackCount] = await Promise.all([
      app.db.release.findMany({ where: { albumArtistId: a.id }, orderBy: [{ year: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], include: releaseInclude }),
      app.db.track.count({ where: { artists: { some: { artistId: a.id } } } }),
    ]);
    return { artist: toArtistDto(a), releases: releases.map(toReleaseDto), trackCount };
  });

  /** Eigenen Künstler anlegen. Parallele Anfragen: der UNIQUE-Index lässt genau eine gewinnen. */
  app.post(
    '/artist',
    { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } }, schema: { tags: ['Künstlerbereich'], body: z.object({ name: z.string().min(1).max(200) }) } },
    async (req, reply) => {
      const userId = authOf(req).userId;
      const { name, key } = validateArtistName(req.body.name);
      if (await ownArtist(req)) throw conflict('Du hast bereits einen eigenen Künstler. Lösche ihn zuerst, um einen neuen anzulegen.', undefined, 'ARTIST_ALREADY_OWNED');
      // Vorhandene Katalogkünstler werden nie automatisch einem Konto zugeordnet
      const existing = await app.db.artist.findUnique({ where: { nameKey: key } });
      if (existing) {
        throw conflict(`Ein Künstler „${existing.name}“ existiert bereits im Katalog. Wähle einen anderen Namen oder bitte die Administration um Zuordnung.`, undefined, 'ARTIST_EXISTS');
      }
      try {
        const a = await app.db.artist.create({ data: { name, nameKey: key, searchText: searchText(name), origin: 'MANUAL', ownerUserId: userId } });
        req.log.info({ userId, artistId: a.id }, 'Account-Künstler angelegt');
        return reply.code(201).send({ artist: toArtistDto(a) });
      } catch (e) {
        if (isUniqueViolation(e)) {
          const mine = await ownArtist(req);
          if (mine) throw conflict('Du hast bereits einen eigenen Künstler.', undefined, 'ARTIST_ALREADY_OWNED');
          throw conflict('Ein Künstler mit diesem Namen wurde gerade angelegt.', undefined, 'ARTIST_EXISTS');
        }
        throw e;
      }
    },
  );

  app.patch('/artist', { schema: { tags: ['Künstlerbereich'], body: z.object({ name: z.string().min(1).max(200) }) } }, async (req) => {
    const a = await requireOwnArtist(req);
    const { name, key } = validateArtistName(req.body.name);
    const other = await app.db.artist.findUnique({ where: { nameKey: key } });
    if (other && other.id !== a.id) throw conflict(`Ein Künstler „${other.name}“ existiert bereits.`, undefined, 'ARTIST_EXISTS');
    const updated = await app.db.artist.update({ where: { id: a.id }, data: { name, nameKey: key, searchText: searchText(name) } }).catch((e) => {
      if (isUniqueViolation(e)) throw conflict('Ein Künstler mit diesem Namen wurde gerade angelegt.', undefined, 'ARTIST_EXISTS');
      throw e;
    });
    return { artist: toArtistDto(updated) };
  });

  app.get('/artist/delete-preview', { schema: { tags: ['Künstlerbereich'] } }, async (req) => artistDeletePreview(app.db, (await requireOwnArtist(req)).id));

  /** Eigenen Künstler löschen (eigene Veröffentlichungen → Papierkorb, Kollaborationen bleiben). Danach ist eine Neuanlage möglich. */
  app.delete('/artist', { schema: { tags: ['Künstlerbereich'] } }, async (req) => {
    const a = await requireOwnArtist(req);
    const res = await deleteArtist(app.db, cfg, a.id, req.log);
    req.log.info({ userId: authOf(req).userId, artistId: a.id, ...res }, 'Account-Künstler gelöscht');
    return { ok: true, ...res };
  });

  app.get(
    '/releases',
    { schema: { tags: ['Künstlerbereich'], querystring: z.object({ ...paging, type: z.enum(['ALBUM', 'EP', 'SINGLE']).optional() }) } },
    async (req) => {
      const a = await requireOwnArtist(req);
      const { offset, limit, type } = req.query;
      const where = { albumArtistId: a.id, type };
      const [items, total] = await Promise.all([
        app.db.release.findMany({ where, orderBy: { createdAt: 'desc' }, skip: offset, take: limit, include: releaseInclude }),
        app.db.release.count({ where }),
      ]);
      return page(items.map(toReleaseDto), offset, limit, total);
    },
  );

  app.patch(
    '/releases/:id',
    {
      schema: {
        tags: ['Künstlerbereich'],
        params: idParam,
        body: z.object({
          title: z.string().trim().min(1).max(300).optional(),
          year: z.number().int().min(1000).max(9999).nullable().optional(),
          genre: z.string().trim().max(100).nullable().optional(),
        }),
      },
    },
    async (req) => {
      const { release } = await ownRelease(req, req.params.id);
      const { title, year, genre } = req.body;
      const r = await app.db.release.update({
        where: { id: release.id },
        data: { title, searchText: title ? searchText(title) : undefined, year, genre: genre === undefined ? undefined : genre || null, metaLocked: true },
        include: releaseInclude,
      });
      return { release: toReleaseDto(r) };
    },
  );

  app.delete('/releases/:id', { schema: { tags: ['Künstlerbereich'], params: idParam } }, async (req) => {
    const { release } = await ownRelease(req, req.params.id);
    const res = await deleteRelease(app.db, cfg, release.id);
    req.log.info({ userId: authOf(req).userId, releaseId: release.id, ...res }, 'Eigene Veröffentlichung gelöscht');
    return { ok: true, ...res };
  });

  /** Mitwirkende auswählen: nur vorhandene Katalogkünstler (Anlegen neuer Künstler bleibt der Verwaltung vorbehalten) */
  app.get(
    '/artists/suggest',
    { schema: { tags: ['Künstlerbereich'], querystring: z.object({ q: z.string().max(200).default(''), limit: z.coerce.number().int().min(1).max(20).default(8) }) } },
    async (req) => {
      const q = normalizeQuery(req.query.q);
      if (!q) return { items: [], exactMatch: null };
      const e = escapeLike(q);
      const rows = await app.db.$queryRaw<Array<{ id: string; name: string; imageId: string | null }>>`
        SELECT id, name, "imageId" FROM "Artist"
        WHERE "searchText" LIKE ${`${e}%`} OR "searchText" LIKE ${`% ${e}%`} OR (length(${q}) > 1 AND "searchText" LIKE ${`%${e}%`})
        ORDER BY CASE WHEN "searchText" LIKE ${`${e}%`} THEN 0 ELSE 1 END, "nameKey"
        LIMIT ${req.query.limit}`;
      const exact = await app.db.artist.findUnique({ where: { nameKey: nameKey(req.query.q) } }).catch(() => null);
      return { items: rows.map(toArtistDto), exactMatch: exact ? toArtistDto(exact) : null };
    },
  );

  // Upload: gleicher Ablauf wie in der Verwaltung, aber nur eigene Uploads und fest der eigene Künstler
  await registerUploadRoutes(fastify, {
    ownUploadsOnly: true,
    beforeCommit: async (req, body: CommitInput) => {
      const a = await requireOwnArtist(req);
      if (body.artistId !== a.id) throw new ApiError(403, 'NOT_OWN_ARTIST', 'Veröffentlichungen sind nur für deinen eigenen Künstler möglich.');
      for (const t of body.tracks) {
        // Hauptkünstler fest = Account-Künstler (an erster Stelle); weitere Mitwirkende sind erlaubt
        if (t.artistIds[0] !== a.id) throw new ApiError(403, 'NOT_OWN_ARTIST', `Hauptkünstler von „${t.title}“ muss dein eigener Künstler sein.`);
      }
      if (body.release.mode === 'existing') {
        const r = await app.db.release.findUnique({ where: { id: body.release.releaseId } });
        if (!r || r.albumArtistId !== a.id) throw notFound('Veröffentlichung nicht gefunden.');
      }
      if (!body.tracks.length && !body.release.coverUploadId) throw badRequest('Keine Audiodateien ausgewählt.');
      return body;
    },
  });
}
