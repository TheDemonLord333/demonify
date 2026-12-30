import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createTestEnv, makeAudio, makePng, makeUser, uploadFileChunked, exists, waitFor, tokenFromMail, type TestEnv } from './helpers.js';
import { signToken } from '../src/lib/tokens.js';
import { buildApp } from '../src/app.js';
import { runLibraryScan } from '../src/services/scanner.js';
import fsp from 'node:fs/promises';
import { vi } from 'vitest';

let env: TestEnv;
let admin: Awaited<ReturnType<typeof makeUser>>;
let alice: Awaited<ReturnType<typeof makeUser>>;
let bob: Awaited<ReturnType<typeof makeUser>>;
const API = '/api/v1';

beforeAll(async () => {
  env = await createTestEnv();
  admin = await makeUser(env, 'chef', 'ADMIN');
  alice = await makeUser(env, 'alice');
  bob = await makeUser(env, 'bob');
});
afterAll(async () => env?.close());

const get = (url: string, headers: Record<string, string>) => env.app.inject({ method: 'GET', url: API + url, headers });
const send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Record<string, string>, payload?: object) =>
  env.app.inject({ method, url: API + url, headers, payload });

describe('API-Grundlagen', () => {
  it('Health-Endpunkt ohne sensible Daten', async () => {
    const res = await env.app.inject({ method: 'GET', url: `${API}/health` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', database: 'ok' });
  });
  it('unbekannte API-Routen liefern JSON-404 statt HTML', async () => {
    const res = await env.app.inject({ method: 'GET', url: `${API}/gibtsnicht` });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
  it('authentifizierte Antworten sind nicht cachebar', async () => {
    const res = await get('/me', alice.auth);
    expect(res.headers['cache-control']).toBe('no-store');
  });
  it('OpenAPI-Dokumentation ist verfügbar', async () => {
    const res = await env.app.inject({ method: 'GET', url: `${API}/openapi.json` });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toEqual(expect.arrayContaining(['/api/v1/search', '/api/v1/admin/releases/commit']));
  });
});

describe('Authentifizierung', () => {
  it('lehnt falsche Passwörter einheitlich ab', async () => {
    const res = await send('POST', '/auth/login', {}, { username: 'alice', password: 'falschfalsch' });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('INVALID_CREDENTIALS');
    const res2 = await send('POST', '/auth/login', {}, { username: 'niemand', password: 'falschfalsch' });
    expect(res2.json().error.code).toBe('INVALID_CREDENTIALS');
  });
  it('lehnt abgelaufene und ungültige Tokens ab', async () => {
    const expired = signToken({ sub: alice.id, sid: crypto.randomUUID(), role: 'USER', exp: Math.floor(Date.now() / 1000) - 5, typ: 'access' }, env.config.AUTH_TOKEN_SECRET);
    expect((await get('/me', { authorization: `Bearer ${expired}` })).statusCode).toBe(401);
    expect((await get('/me', { authorization: 'Bearer kaputt.token' })).statusCode).toBe(401);
    const forged = signToken({ sub: alice.id, sid: crypto.randomUUID(), role: 'ADMIN', exp: Math.floor(Date.now() / 1000) + 60, typ: 'access' }, 'falsches-geheimnis-0123456789abcdefghijkl');
    expect((await get('/me', { authorization: `Bearer ${forged}` })).statusCode).toBe(401);
  });
  it('rotiert Refresh-Tokens und erkennt Wiederverwendung', async () => {
    const u = await makeUser(env, 'rotator');
    const r1 = await send('POST', '/auth/refresh', {}, { refreshToken: u.refreshToken });
    expect(r1.statusCode).toBe(200);
    const t2 = r1.json() as { accessToken: string; refreshToken: string };
    expect(t2.refreshToken).not.toBe(u.refreshToken);
    // altes Token erneut → abgelehnt
    expect((await send('POST', '/auth/refresh', {}, { refreshToken: u.refreshToken })).statusCode).toBe(401);
    expect((await get('/me', { authorization: `Bearer ${t2.accessToken}` })).statusCode).toBe(200);
  });
  it('Abmelden widerruft die Sitzung sofort', async () => {
    const u = await makeUser(env, 'abmelder');
    expect((await send('POST', '/auth/logout', u.auth)).statusCode).toBe(200);
    expect((await get('/me', u.auth)).statusCode).toBe(401);
    expect((await send('POST', '/auth/refresh', {}, { refreshToken: u.refreshToken })).statusCode).toBe(401);
  });
  it('Sperren eines Benutzers beendet alle Sitzungen', async () => {
    const u = await makeUser(env, 'gesperrt');
    const res = await send('PATCH', `/admin/users/${u.id}`, admin.auth, { disabled: true });
    expect(res.statusCode).toBe(200);
    expect((await get('/me', u.auth)).statusCode).toBe(401);
    const login = await send('POST', '/auth/login', {}, { username: 'gesperrt', password: 'TestPasswort123' });
    expect(login.statusCode).toBe(403);
  });
  it('Web-Login setzt HttpOnly-Cookies und verlangt CSRF-Token', async () => {
    const res = await send('POST', '/auth/login', {}, { username: 'alice', password: 'TestPasswort123', client: 'web' });
    expect(res.statusCode).toBe(200);
    const cookies = res.cookies as Array<{ name: string; value: string; httpOnly?: boolean; sameSite?: string }>;
    const at = cookies.find((c) => c.name === 'dmf_at')!;
    const csrf = cookies.find((c) => c.name === 'dmf_csrf')!;
    expect(at.httpOnly).toBe(true);
    expect(at.sameSite).toBe('Strict');
    expect(res.json().accessToken).toBeUndefined();
    const cookieHeader = `dmf_at=${at.value}; dmf_csrf=${csrf.value}`;
    expect((await get('/me', { cookie: cookieHeader })).statusCode).toBe(200);
    // Zustandsändernde Anfrage ohne CSRF-Header → 403
    const noCsrf = await send('POST', '/playlists', { cookie: cookieHeader }, { name: 'X' });
    expect(noCsrf.statusCode).toBe(403);
    const withCsrf = await send('POST', '/playlists', { cookie: cookieHeader, 'x-csrf-token': csrf.value }, { name: 'X' });
    expect(withCsrf.statusCode).toBe(200);
  });
  it('Web-Refresh per Cookie (ohne Body) rotiert die Sitzung', async () => {
    const res = await send('POST', '/auth/login', {}, { username: 'bob', password: 'TestPasswort123', client: 'web' });
    const cookies = res.cookies as Array<{ name: string; value: string }>;
    const rt = cookies.find((c) => c.name === 'dmf_rt')!.value;
    const csrf = cookies.find((c) => c.name === 'dmf_csrf')!.value;
    const noCsrf = await env.app.inject({ method: 'POST', url: `${API}/auth/refresh`, headers: { cookie: `dmf_rt=${rt}; dmf_csrf=${csrf}` } });
    expect(noCsrf.statusCode).toBe(403);
    const ok = await env.app.inject({ method: 'POST', url: `${API}/auth/refresh`, headers: { cookie: `dmf_rt=${rt}; dmf_csrf=${csrf}`, 'x-csrf-token': csrf } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().csrfToken).toBeTruthy();
  });
  it('Einladung kann genau einmal eingelöst werden', async () => {
    const inv = await send('POST', '/admin/invites', admin.auth, { role: 'USER', expiresInHours: 1 });
    expect(inv.statusCode).toBe(201);
    const { code } = inv.json() as { code: string };
    // Mit eingerichtetem Mailversand: Anzeigename und E-Mail sind Pflicht
    const r0 = await send('POST', '/auth/invites/redeem', {}, { code, username: 'eingeladen', password: 'EinPasswort123' });
    expect(r0.json().error.code).toBe('EMAIL_REQUIRED');
    const sentBefore = env.app.mailer.sent.length;
    const r1 = await send('POST', '/auth/invites/redeem', {}, { code, username: 'eingeladen', password: 'EinPasswort123', displayName: 'Eingeladen', email: 'Eingeladen@Example.org' });
    expect(r1.statusCode).toBe(200);
    expect(r1.json().emailSent).toBe(true);
    expect(env.app.mailer.sent.length).toBe(sentBefore + 1);
    expect(env.app.mailer.sent.at(-1)!.to).toBe('Eingeladen@Example.org');
    const r2 = await send('POST', '/auth/invites/redeem', {}, { code, username: 'nochmal', password: 'EinPasswort123', displayName: 'X', email: 'x@example.org' });
    expect(r2.statusCode).toBe(410);
  });
});

describe('Berechtigungen', () => {
  it('normale Benutzer können keine Verwaltungsfunktionen verwenden', async () => {
    for (const [m, url] of [
      ['GET', '/admin/users'],
      ['POST', '/admin/artists'],
      ['POST', '/admin/library/scan'],
      ['POST', '/admin/uploads'],
      ['GET', '/admin/jobs'],
      ['POST', '/admin/invites'],
    ] as const) {
      const res = await env.app.inject({ method: m, url: API + url, headers: alice.auth, payload: m === 'GET' ? undefined : { name: 'x' } });
      expect(res.statusCode, `${m} ${url}`).toBe(403);
    }
  });
  it('Rollenentzug wirkt sofort, auch mit gültigem Token', async () => {
    const u = await makeUser(env, 'zweitadmin', 'ADMIN');
    expect((await get('/admin/stats', u.auth)).statusCode).toBe(200);
    await send('PATCH', `/admin/users/${u.id}`, admin.auth, { role: 'USER' });
    expect((await get('/admin/stats', u.auth)).statusCode).toBe(403);
  });
  it('letzter Administrator kann nicht entfernt werden', async () => {
    const res = await send('PATCH', `/admin/users/${admin.id}`, admin.auth, { role: 'USER' });
    expect(res.statusCode).toBe(409);
  });
});

describe('Künstler-Eindeutigkeit', () => {
  it('verhindert normalisierte Duplikate (inkl. DB-Constraint)', async () => {
    const r1 = await send('POST', '/admin/artists', admin.auth, { name: 'The Demon Lord' });
    expect(r1.statusCode).toBe(201);
    for (const name of ['the demon lord', '  THE   DEMON LORD ', 'Ｔｈｅ Demon Lord']) {
      const r = await send('POST', '/admin/artists', admin.auth, { name });
      expect(r.statusCode, name).toBe(409);
      expect(r.json().error.code).toBe('ARTIST_EXISTS');
    }
    await expect(
      env.db.artist.create({ data: { name: 'x', nameKey: 'the demon lord', searchText: 'x' } }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
  it('gleichzeitige Anlage desselben Namens ergibt genau einen Künstler', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => send('POST', '/admin/artists', admin.auth, { name: 'Gleichzeitig' })),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(4);
  });
  it('liefert Live-Vorschläge ab dem ersten Buchstaben und Ähnlichkeitshinweise', async () => {
    await send('POST', '/admin/artists', admin.auth, { name: 'Björk' });
    const s = await get('/admin/artists/suggest?q=t', admin.auth);
    expect(s.json().items.map((a: { name: string }) => a.name)).toContain('The Demon Lord');
    const check = await get(`/admin/artists/check?name=${encodeURIComponent('Bjork')}`, admin.auth);
    expect(check.json().exists).toBe(false);
    expect(check.json().similar.map((a: { name: string }) => a.name)).toContain('Björk');
    // Ähnlich, aber verschieden → darf angelegt werden
    expect((await send('POST', '/admin/artists', admin.auth, { name: 'Bjork' })).statusCode).toBe(201);
  });
});

describe('Upload und automatische Ablage', () => {
  let releaseId: string;
  let artistId: string;
  let featId: string;
  const fixtures = () => path.join(env.root, 'fixtures');

  it('legt Album mit Track-Unterordnern, Release- und Songcover korrekt ab', async () => {
    await fs.mkdir(fixtures(), { recursive: true });
    makeAudio(path.join(fixtures(), 'eins.flac'), { freq: 300, tags: { title: 'Erster Song' } });
    makeAudio(path.join(fixtures(), 'zwei.mp3'), { freq: 500, format: 'mp3' });
    makePng(path.join(fixtures(), 'album.png'), 'purple');
    makePng(path.join(fixtures(), 'song.png'), 'green');
    artistId = (await send('POST', '/admin/artists', admin.auth, { name: 'Upload Künstler' })).json().artist.id;
    featId = (await send('POST', '/admin/artists', admin.auth, { name: 'Gast' })).json().artist.id;

    const a1 = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'eins.flac'), 'AUDIO');
    const a2 = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'zwei.mp3'), 'AUDIO');
    const cover = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'album.png'), 'IMAGE');
    const songCover = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'song.png'), 'IMAGE');
    expect([a1, a2, cover, songCover].map((u) => u.upload.status)).toEqual(['VALIDATED', 'VALIDATED', 'VALIDATED', 'VALIDATED']);
    expect(a1.upload.probe.tags).toMatchObject({ title: 'Erster Song' });

    const key = crypto.randomUUID();
    const body = {
      idempotencyKey: key,
      artistId,
      release: { mode: 'new', title: 'Albumtitel', type: 'ALBUM', year: 2026, coverUploadId: cover.upload.id },
      tracks: [
        { uploadId: a1.upload.id, title: 'Erster Song', discNumber: 1, trackNumber: 1, artistIds: [artistId], featuredArtistIds: [] },
        { uploadId: a2.upload.id, title: 'Zweiter Song', discNumber: 1, trackNumber: 2, artistIds: [artistId], featuredArtistIds: [featId], coverUploadId: songCover.upload.id },
      ],
    };
    const res = await send('POST', '/admin/releases/commit', admin.auth, body);
    expect(res.statusCode, res.body).toBe(200);
    releaseId = res.json().result.releaseId;
    const m = env.config.MUSIC_DIR;
    expect(await exists(path.join(m, 'Upload Künstler/Alben/2026 - Albumtitel/cover.png'))).toBe(true);
    expect(await exists(path.join(m, 'Upload Künstler/Alben/2026 - Albumtitel/01 - Erster Song/audio.flac'))).toBe(true);
    expect(await exists(path.join(m, 'Upload Künstler/Alben/2026 - Albumtitel/02 - Zweiter Song/audio.mp3'))).toBe(true);
    expect(await exists(path.join(m, 'Upload Künstler/Alben/2026 - Albumtitel/02 - Zweiter Song/cover.png'))).toBe(true);

    // Wiederholte Abschlussanfrage → gleiches Ergebnis, keine Duplikate
    const again = await send('POST', '/admin/releases/commit', admin.auth, body);
    expect(again.statusCode).toBe(200);
    expect(again.json().result.releaseId).toBe(releaseId);
    expect(await env.db.release.count({ where: { title: 'Albumtitel' } })).toBe(1);
    expect(await env.db.track.count({ where: { releaseId } })).toBe(2);
  });

  it('verwendet Songcover, sonst Veröffentlichungscover', async () => {
    const res = await get(`/releases/${releaseId}`, alice.auth);
    const { release, tracks } = res.json();
    expect(release.coverImageId).toBeTruthy();
    expect(tracks[0].hasOwnCover).toBe(false);
    expect(tracks[0].coverImageId).toBe(release.coverImageId);
    expect(tracks[1].hasOwnCover).toBe(true);
    expect(tracks[1].coverImageId).not.toBe(release.coverImageId);
    expect(tracks[1].artists.map((a: { name: string; role: string }) => `${a.name}:${a.role}`)).toEqual(['Upload Künstler:PRIMARY', 'Gast:FEATURED']);
    const img = await get(`/images/${tracks[1].coverImageId}?size=thumb`, alice.auth);
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(img.headers['cache-control']).toContain('private');
    expect((await env.app.inject({ method: 'GET', url: `${API}/images/${tracks[1].coverImageId}` })).statusCode).toBe(401);
  });

  it('gleichnamige Veröffentlichung desselben Künstlers → eigener Ordner, nichts überschrieben', async () => {
    const before = await fs.readFile(path.join(env.config.MUSIC_DIR, 'Upload Künstler/Alben/2026 - Albumtitel/01 - Erster Song/audio.flac'));
    makeAudio(path.join(fixtures(), 'drei.ogg'), { freq: 700, format: 'ogg' });
    const a = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'drei.ogg'), 'AUDIO');
    const res = await send('POST', '/admin/releases/commit', admin.auth, {
      idempotencyKey: crypto.randomUUID(),
      artistId,
      release: { mode: 'new', title: 'Albumtitel', type: 'ALBUM', year: 2026 },
      tracks: [{ uploadId: a.upload.id, title: 'Erster Song', discNumber: 1, trackNumber: 1, artistIds: [artistId], featuredArtistIds: [] }],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().result.releaseFolder).toMatch(/^Upload Künstler\/Alben\/2026 - Albumtitel \[[0-9a-f]{8}\]$/);
    const after = await fs.readFile(path.join(env.config.MUSIC_DIR, 'Upload Künstler/Alben/2026 - Albumtitel/01 - Erster Song/audio.flac'));
    expect(after.equals(before)).toBe(true);
    expect(await env.db.release.count({ where: { title: 'Albumtitel', albumArtistId: artistId } })).toBe(2);
  });

  it('Einzel-Single landet direkt im Veröffentlichungsordner', async () => {
    makeAudio(path.join(fixtures(), 'single.m4a'), { freq: 900, format: 'm4a' });
    makePng(path.join(fixtures(), 'single.png'), 'red');
    const a = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'single.m4a'), 'AUDIO');
    const c = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'single.png'), 'IMAGE');
    const res = await send('POST', '/admin/releases/commit', admin.auth, {
      idempotencyKey: crypto.randomUUID(),
      artistId,
      release: { mode: 'new', title: 'Singletitel', type: 'SINGLE', year: 2026, coverUploadId: c.upload.id },
      tracks: [{ uploadId: a.upload.id, title: 'Singletitel', discNumber: 1, trackNumber: 1, artistIds: [artistId], featuredArtistIds: [] }],
    });
    expect(res.statusCode, res.body).toBe(200);
    const dir = path.join(env.config.MUSIC_DIR, 'Upload Künstler/Singles/2026 - Singletitel');
    expect((await fs.readdir(dir)).sort()).toEqual(['audio.m4a', 'cover.png']);
  });

  it('weist manipulierte Dateien zurück (Inhalt statt Endung geprüft)', async () => {
    await fs.writeFile(path.join(fixtures(), 'fake.mp3'), Buffer.from('Das ist kein Audio '.repeat(100)));
    const u = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'fake.mp3'), 'AUDIO');
    expect(u.upload.status).toBe('INVALID');
    await fs.writeFile(path.join(fixtures(), 'fake.png'), Buffer.from('kein Bild'.repeat(50)));
    const i = await uploadFileChunked(env, admin.auth, path.join(fixtures(), 'fake.png'), 'IMAGE');
    expect(i.upload.status).toBe('INVALID');
  });

  it('Abschnitts-Upload ist fortsetzbar und prüft den Offset', async () => {
    const data = Buffer.alloc(3 * 1024 * 1024 + 10, 1);
    const created = (await send('POST', '/admin/uploads', admin.auth, { kind: 'AUDIO', filename: 'x.flac', size: data.length })).json();
    const id = created.upload.id;
    const chunk = created.chunkSize;
    const put = (off: number, len: number) =>
      env.app.inject({
        method: 'PUT',
        url: `${API}/admin/uploads/${id}/content`,
        headers: { ...admin.auth, 'content-type': 'application/octet-stream', 'upload-offset': String(off) },
        payload: data.subarray(off, off + len),
      });
    expect((await put(0, chunk)).statusCode).toBe(200);
    const wrong = await put(0, chunk);
    expect(wrong.statusCode).toBe(409);
    expect(wrong.json().error.details.receivedSize).toBe(chunk);
    const status = await get(`/admin/uploads/${id}`, admin.auth);
    expect(status.json().upload.receivedSize).toBe(chunk);
    expect((await put(chunk, chunk * 2)).statusCode).toBe(413);
    expect((await send('POST', `/admin/uploads/${id}/complete`, admin.auth)).statusCode).toBe(409);
    expect((await send('DELETE', `/admin/uploads/${id}`, admin.auth)).json().upload.status).toBe('ABORTED');
  });
});

describe('Gleichnamige Songs und Suche', () => {
  it('erlaubt gleichnamige Songs/Alben bei verschiedenen Künstlern und findet sie über den Künstlernamen', async () => {
    const m = env.config.MUSIC_DIR;
    for (const artist of ['Linkin Park', 'Andere Band']) {
      const dir = path.join(m, artist, 'Alben', '2003 - Meteora', '01 - Numb');
      await fs.mkdir(dir, { recursive: true });
      makeAudio(path.join(dir, 'audio.flac'), { tags: { title: 'Numb', artist } });
    }
    const featDir = path.join(m, 'Linkin Park', 'Singles', '2004 - Numb Encore');
    await fs.mkdir(featDir, { recursive: true });
    makeAudio(path.join(featDir, 'audio.mp3'), { format: 'mp3', tags: { title: 'Numb/Encore', artist: 'Linkin Park feat. Jay-Z' } });
    const summary = await runLibraryScan(env.db, env.config);
    expect(summary.errors).toBe(0);

    const numb = await get('/search?q=numb', alice.auth);
    const tracks = numb.json().tracks.items as Array<{ title: string; artists: Array<{ name: string }>; release: { title: string; albumArtist: { name: string } } }>;
    expect(tracks.filter((t) => t.title === 'Numb')).toHaveLength(2);
    expect(new Set(tracks.filter((t) => t.title === 'Numb').map((t) => t.release.albumArtist.name))).toEqual(new Set(['Linkin Park', 'Andere Band']));
    expect(numb.json().releases.items.length).toBeGreaterThanOrEqual(1);

    const byArtist = await get('/search?q=linkin', alice.auth);
    expect(byArtist.json().tracks.items.map((t: { title: string }) => t.title)).toEqual(expect.arrayContaining(['Numb', 'Numb/Encore']));
    expect(byArtist.json().artists.items[0].name).toBe('Linkin Park');

    const byFeature = await get('/search?q=jay-z', alice.auth);
    expect(byFeature.json().tracks.items.map((t: { title: string }) => t.title)).toContain('Numb/Encore');

    const oneLetter = await get('/search?q=n', alice.auth);
    expect(oneLetter.json().tracks.items.length).toBeGreaterThan(0);

    const multi = await get('/search?q=andere%20numb', alice.auth);
    expect(multi.json().tracks.items).toHaveLength(1);

    const empty = await get('/search?q=xyzxyz', alice.auth);
    expect(empty.json().tracks.items).toHaveLength(0);

    const paged = await get('/search/tracks?q=numb&limit=1&offset=0', alice.auth);
    expect(paged.json().items).toHaveLength(1);
    expect(paged.json().nextOffset).toBe(1);
  });
});

describe('Bibliotheksscan', () => {
  it('wiederholte Scans erzeugen keine Duplikate; Verschiebungen und fehlende Dateien werden erkannt', async () => {
    const m = env.config.MUSIC_DIR;
    const dir = path.join(m, 'Scan Band', 'EPs', '2025 - Scan EP');
    await fs.mkdir(path.join(dir, '01 - Eins'), { recursive: true });
    await fs.mkdir(path.join(dir, '02 - Zwei'), { recursive: true });
    makePng(path.join(dir, 'cover.jpg'.replace('.jpg', '.png')), 'blue');
    makeAudio(path.join(dir, '01 - Eins', 'audio.flac'), { freq: 330 });
    makeAudio(path.join(dir, '02 - Zwei', 'audio.flac'), { freq: 660 });
    makePng(path.join(dir, '02 - Zwei', 'cover.png'), 'yellow');
    await fs.writeFile(path.join(dir, '02 - Zwei', 'kaputt.mp3'), 'kein mp3');
    makePng(path.join(m, 'Scan Band', 'artist.png'), 'orange');

    const s1 = await runLibraryScan(env.db, env.config);
    expect(s1.errors).toBe(1); // kaputte Datei einzeln gemeldet, Scan läuft weiter
    const count1 = await env.db.track.count();
    const release = await env.db.release.findFirstOrThrow({ where: { title: 'Scan EP' }, include: { albumArtist: true } });
    expect(release.type).toBe('EP');
    expect(release.coverImageId).toBeTruthy();
    expect(release.albumArtist.imageId).toBeTruthy();
    const tracks = await env.db.track.findMany({ where: { releaseId: release.id }, orderBy: { trackNumber: 'asc' } });
    expect(tracks.map((t) => t.title)).toEqual(['Eins', 'Zwei']);
    expect(tracks[0]!.coverImageId).toBeNull();
    expect(tracks[1]!.coverImageId).toBeTruthy();
    expect(tracks[0]!.needsReview).toBe(false);

    const s2 = await runLibraryScan(env.db, env.config);
    expect(s2.added).toBe(0);
    expect(await env.db.track.count()).toBe(count1);
    expect(await env.db.artist.count({ where: { name: 'Scan Band' } })).toBe(1);

    // Favorit + Playlist auf Track "Eins"
    await send('PUT', `/library/favorites/${tracks[0]!.id}`, alice.auth);
    // Datei verschieben → gleicher Track, neuer Pfad
    await fs.rename(path.join(dir, '01 - Eins'), path.join(dir, '01 - Eins (neu)'));
    const s3 = await runLibraryScan(env.db, env.config);
    expect(s3.moved).toBe(1);
    expect(s3.added).toBe(0);
    const moved = await env.db.track.findUniqueOrThrow({ where: { id: tracks[0]!.id } });
    expect(moved.audioRelPath).toContain('01 - Eins (neu)');
    expect(moved.available).toBe(true);

    // Datei gelöscht (Ordner vollständig gelesen) → Track verschwindet aus dem Katalog, Album bleibt mit dem Rest
    await fs.rename(path.join(dir, '01 - Eins (neu)', 'audio.flac'), path.join(env.root, 'weg.flac'));
    const s4 = await runLibraryScan(env.db, env.config);
    expect(s4.missing).toBe(1);
    expect(s4.removedTracks).toBe(1);
    expect(await env.db.track.findUnique({ where: { id: tracks[0]!.id } })).toBeNull();
    expect(await env.db.favoriteTrack.count({ where: { trackId: tracks[0]!.id } })).toBe(0);
    expect(await env.db.release.findUnique({ where: { id: release.id } })).not.toBeNull();
    expect(await env.db.track.count({ where: { releaseId: release.id } })).toBe(1);

    // Zurücklegen → wird wieder importiert
    await fs.rename(path.join(env.root, 'weg.flac'), path.join(dir, '01 - Eins (neu)', 'audio.flac'));
    const s5 = await runLibraryScan(env.db, env.config);
    expect(s5.added).toBe(1);
    expect(await env.db.track.count({ where: { releaseId: release.id } })).toBe(2);
  });

  it('überschreibt manuell gepflegte Metadaten nicht', async () => {
    const t = await env.db.track.findFirstOrThrow({ where: { title: 'Zwei' } });
    const res = await send('PATCH', `/admin/tracks/${t.id}`, admin.auth, { title: 'Zwei (bearbeitet)' });
    expect(res.statusCode).toBe(200);
    const file = path.join(env.config.MUSIC_DIR, t.audioRelPath);
    const now = new Date(Date.now() + 5000);
    await fs.utimes(file, now, now); // Datei „geändert“
    const s = await runLibraryScan(env.db, env.config);
    expect(s.updated).toBe(1);
    expect((await env.db.track.findUniqueOrThrow({ where: { id: t.id } })).title).toBe('Zwei (bearbeitet)');
  });
});

describe('Katalogabgleich nach Scan und Künstler löschen', () => {
  const m = () => env.config.MUSIC_DIR;
  async function single(artistFolder: string, title: string, tags: Record<string, string>, freq: number) {
    const dir = path.join(m(), artistFolder, 'Singles', `2025 - ${title}`);
    await fs.mkdir(dir, { recursive: true });
    makeAudio(path.join(dir, 'audio.flac'), { freq, tags: { title, ...tags } });
    return dir;
  }
  const artistByName = (name: string) => env.db.artist.findFirst({ where: { name } });

  it('Prüffall Testartist/Execute: Datei weg → Veröffentlichung und automatisch erkannte Künstler verschwinden', async () => {
    const dir = await single('Testartist', 'Kollabo', { artist: 'Testartist feat. Execute' }, 500);
    const s1 = await runLibraryScan(env.db, env.config);
    expect(s1.errors).toBeGreaterThanOrEqual(0);
    const execute = await artistByName('Execute');
    const testartist = await artistByName('Testartist');
    expect(execute?.origin).toBe('SCAN');
    expect(testartist?.origin).toBe('SCAN');
    const rel = await env.db.release.findFirstOrThrow({ where: { title: 'Kollabo' } });

    // Gleicher Zustand → gleiches Ergebnis
    const s2 = await runLibraryScan(env.db, env.config);
    expect(s2.removedTracks + s2.removedReleases + s2.removedArtists).toBe(0);
    expect(await artistByName('Execute')).not.toBeNull();

    // Ordner mit der letzten Audiodatei löschen → Veröffentlichung + beide SCAN-Künstler weg
    await fs.rm(dir, { recursive: true });
    const s3 = await runLibraryScan(env.db, env.config);
    expect(s3.removedTracks).toBe(1);
    expect(s3.removedReleases).toBeGreaterThanOrEqual(1);
    expect(await env.db.release.findUnique({ where: { id: rel.id } })).toBeNull();
    expect(await artistByName('Execute')).toBeNull();
    expect(await artistByName('Testartist')).toBeNull();
    const s4 = await runLibraryScan(env.db, env.config);
    expect(s4.removedTracks + s4.removedReleases + s4.removedArtists).toBe(0);
  });

  it('Mitwirkender Künstler bleibt, solange eine andere Veröffentlichung auf ihn verweist; manuelle Künstler bleiben immer', async () => {
    const d1 = await single('Testartist', 'Eins mit Gast', { artist: 'Testartist feat. Execute' }, 510);
    await single('Andere Band', 'Gastauftritt', { artist: 'Andere Band feat. Execute' }, 520);
    const manual = await send('POST', '/admin/artists', admin.auth, { name: 'Handangelegt' });
    expect(manual.statusCode).toBe(201);
    expect((await artistByName('Handangelegt'))?.origin).toBe('MANUAL');
    await runLibraryScan(env.db, env.config);
    await fs.rm(d1, { recursive: true });
    const s = await runLibraryScan(env.db, env.config);
    expect(s.removedTracks).toBe(1);
    expect(await artistByName('Execute')).not.toBeNull(); // noch auf „Gastauftritt“
    expect(await artistByName('Testartist')).toBeNull();
    expect(await artistByName('Handangelegt')).not.toBeNull();
  });

  it('nicht lesbarer Ordner oder leeres Musikverzeichnis lösen keine Löschung aus', async () => {
    const before = await env.db.track.count();
    expect(before).toBeGreaterThan(0);
    const underBand = await env.db.track.count({ where: { audioRelPath: { startsWith: 'Andere Band/' } } });
    expect(underBand).toBeGreaterThanOrEqual(1);
    // Ein Unterordner kann nicht gelesen werden → darunter nichts löschen, nur „nicht verfügbar“
    const real = fsp.readdir.bind(fsp);
    const spy = vi.spyOn(fsp, 'readdir').mockImplementation((async (p: unknown, o: unknown) => {
      if (String(p).endsWith(`${path.sep}Andere Band`)) throw Object.assign(new Error('EIO: Ein-/Ausgabefehler'), { code: 'EIO' });
      return real(p as string, o as never);
    }) as never);
    try {
      const s = await runLibraryScan(env.db, env.config);
      expect(s.unreadableDirs).toContain('Andere Band');
      expect(s.unconfirmedMissing).toBe(underBand);
      expect(s.removedTracks).toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect(await env.db.track.count()).toBe(before);
    const gast = await env.db.track.findFirstOrThrow({ where: { title: 'Gastauftritt' } });
    expect(gast.available).toBe(false);
    // Wieder lesbar → wieder verfügbar
    const s2 = await runLibraryScan(env.db, env.config);
    expect(s2.restored).toBe(underBand);

    // Leeres Musikverzeichnis (z. B. Datenträger nicht eingehängt) → Scan schlägt fehl, nichts gelöscht
    const away = path.join(env.root, 'music-weg');
    await fs.rename(m(), away);
    await fs.mkdir(m());
    await expect(runLibraryScan(env.db, env.config)).rejects.toThrow(/leer/);
    expect(await env.db.track.count()).toBe(before);
    await fs.rm(m(), { recursive: true });
    await fs.rename(away, m());
  });

  it('Künstler löschen: eigene Veröffentlichungen → Papierkorb, Gastauftritte bleiben, nichts kehrt beim Scan zurück', async () => {
    const own = await single('Execute', 'Eigene Single', { artist: 'Execute' }, 530);
    const coop = await single('Testartist', 'Mit Execute', { artist: 'Testartist feat. Execute' }, 540);
    await runLibraryScan(env.db, env.config);
    const execute = (await artistByName('Execute'))!;
    await send('PUT', `/library/artists/${execute.id}`, alice.auth);

    const preview = await get(`/admin/artists/${execute.id}/delete-preview`, admin.auth);
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ ownReleases: 1, ownTracks: 1, otherReleases: 2 });

    expect((await send('DELETE', `/admin/artists/${execute.id}`, alice.auth)).statusCode).toBe(403);
    const del = await send('DELETE', `/admin/artists/${execute.id}`, admin.auth);
    expect(del.statusCode).toBe(200);
    expect(del.json()).toMatchObject({ removedReleases: 1, removedTracks: 1, movedFiles: 1 });
    expect(await artistByName('Execute')).toBeNull();
    expect(await env.db.release.findFirst({ where: { title: 'Eigene Single' } })).toBeNull();
    // Eigene Datei liegt im Papierkorb, nicht gelöscht
    expect(await exists(path.join(own, 'audio.flac'))).toBe(false);
    expect(await exists(path.join(m(), del.json().trashFolder, 'Execute', 'Singles', '2025 - Eigene Single', 'audio.flac'))).toBe(true);
    // Gemeinsame Veröffentlichung bleibt verfügbar, Testartist bleibt Hauptkünstler
    const coopTrack = await env.db.track.findFirstOrThrow({ where: { title: 'Mit Execute' }, include: { artists: { include: { artist: true } } } });
    expect(coopTrack.available).toBe(true);
    expect(coopTrack.artists.map((a) => a.artist.name)).toEqual(['Testartist']);
    expect(await exists(path.join(coop, 'audio.flac'))).toBe(true);

    // Nächster Scan: nichts kehrt zurück, nichts wird zusätzlich gelöscht
    const s = await runLibraryScan(env.db, env.config);
    expect(s.added).toBe(0);
    expect(s.removedTracks).toBe(0);
    expect(await artistByName('Execute')).toBeNull();
    expect(await env.db.track.findFirst({ where: { title: 'Mit Execute' } })).not.toBeNull();
    expect((await get('/admin/artists/00000000-0000-4000-8000-000000000000/delete-preview', admin.auth)).statusCode).toBe(404);
  });
});

describe('Autoplay: ähnliche Titel', () => {
  it('liefert nur abspielbare Titel mit gleichem Genre oder Künstler, nie den Ausgangstitel', async () => {
    const m = env.config.MUSIC_DIR;
    const mk = async (artist: string, title: string, genre: string, freq: number) => {
      const dir = path.join(m, artist, 'Singles', `2024 - ${title}`);
      await fs.mkdir(dir, { recursive: true });
      makeAudio(path.join(dir, 'audio.flac'), { freq, tags: { title, artist, genre } });
    };
    await mk('Radio Eins', 'Basis', 'Synthwave', 700);
    await mk('Radio Eins', 'Gleicher Künstler', 'Jazz', 710);
    await mk('Radio Zwei', 'Gleiches Genre', 'synthwave', 720);
    await mk('Radio Drei', 'Unpassend', 'Polka', 730);
    await runLibraryScan(env.db, env.config);
    const id = async (title: string) => (await env.db.track.findFirstOrThrow({ where: { title } })).id;
    const baseId = await id('Basis');
    const r = await get(`/tracks/${baseId}/similar?limit=50`, alice.auth);
    expect(r.statusCode).toBe(200);
    const titles = (r.json().items as Array<{ title: string; id: string; available: boolean }>).map((t) => t.title);
    expect(titles).toContain('Gleicher Künstler');
    expect(titles).toContain('Gleiches Genre');
    expect(titles).not.toContain('Unpassend');
    expect(titles).not.toContain('Basis');
    // exclude wird beachtet; nicht verfügbare Titel nie
    const ex = await get(`/tracks/${baseId}/similar?exclude=${await id('Gleiches Genre')}`, alice.auth);
    expect(ex.json().items.map((t: { title: string }) => t.title)).not.toContain('Gleiches Genre');
    await env.db.track.update({ where: { id: await id('Gleicher Künstler') }, data: { available: false } });
    const un = await get(`/tracks/${baseId}/similar`, alice.auth);
    expect(un.json().items.map((t: { title: string }) => t.title)).not.toContain('Gleicher Künstler');
    // Kein passender Titel → leere Liste
    const none = await get(`/tracks/${await id('Unpassend')}/similar`, alice.auth);
    expect(none.json().items).toEqual([]);
  });
});

describe('Streaming', () => {
  it('unterstützt Range-Anfragen und lehnt ungültige Signaturen ab', async () => {
    const t = await env.db.track.findFirstOrThrow({ where: { available: true } });
    const r = await send('POST', `/tracks/${t.id}/stream-url`, alice.auth, { quality: 'original' });
    expect(r.statusCode).toBe(200);
    const { url } = r.json() as { url: string };
    expect(url).not.toContain(alice.token);
    const full = await env.app.inject({ method: 'GET', url });
    expect(full.statusCode).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    const size = Number(full.headers['content-length']);
    const part = await env.app.inject({ method: 'GET', url, headers: { range: 'bytes=10-19' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 10-19/${size}`);
    expect(part.rawPayload.length).toBe(10);
    const tail = await env.app.inject({ method: 'GET', url, headers: { range: 'bytes=-5' } });
    expect(tail.rawPayload.length).toBe(5);
    const bad = await env.app.inject({ method: 'GET', url, headers: { range: `bytes=${size + 10}-` } });
    expect(bad.statusCode).toBe(416);
    const tampered = await env.app.inject({ method: 'GET', url: url.replace(/sig=[^&]+/, 'sig=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') });
    expect(tampered.statusCode).toBe(403);
    const otherTrack = await env.db.track.findFirstOrThrow({ where: { id: { not: t.id } } });
    const swapped = await env.app.inject({ method: 'GET', url: url.replace(t.id, otherTrack.id) });
    expect(swapped.statusCode).toBe(403);
  });
  it('liefert per X-Accel-Redirect aus, wenn konfiguriert', async () => {
    env.config.MEDIA_ACCEL_REDIRECT = true;
    try {
      const t = await env.db.track.findFirstOrThrow({ where: { available: true, audioRelPath: { contains: ' ' } } });
      const { url } = (await send('POST', `/tracks/${t.id}/stream-url`, alice.auth, {})).json() as { url: string };
      const res = await env.app.inject({ method: 'GET', url });
      expect(res.headers['x-accel-redirect']).toBe('/_protected/music/' + t.audioRelPath.split('/').map(encodeURIComponent).join('/'));
      expect(res.rawPayload.length).toBe(0);
    } finally {
      env.config.MEDIA_ACCEL_REDIRECT = false;
    }
  });
  it('Streaming-URL wird nach Abmelden ungültig', async () => {
    const u = await makeUser(env, 'streamer');
    const t = await env.db.track.findFirstOrThrow({ where: { available: true } });
    const { url } = (await send('POST', `/tracks/${t.id}/stream-url`, u.auth, {})).json() as { url: string };
    await send('POST', '/auth/logout', u.auth);
    expect((await env.app.inject({ method: 'GET', url })).statusCode).toBe(403);
  });
});

describe('Private Nutzerdaten', () => {
  it('Playlists sind privat, Reihenfolge und Favoriten bleiben gespeichert', async () => {
    const tracks = await env.db.track.findMany({ take: 3, orderBy: { createdAt: 'asc' } });
    const created = await send('POST', '/playlists', alice.auth, { name: 'Alices Mix', trackIds: tracks.map((t) => t.id) });
    expect(created.statusCode).toBe(200);
    const pid = created.json().playlist.id;
    expect((await get(`/playlists/${pid}`, bob.auth)).statusCode).toBe(404);
    expect((await send('DELETE', `/playlists/${pid}`, bob.auth)).statusCode).toBe(404);
    expect((await get('/playlists', bob.auth)).json().items.find((p: { id: string }) => p.id === pid)).toBeUndefined();
    expect((await get('/search/playlists?q=alices', bob.auth)).json().items).toHaveLength(0);
    expect((await get('/search/playlists?q=alices', alice.auth)).json().items).toHaveLength(1);

    const detail = (await get(`/playlists/${pid}`, alice.auth)).json();
    const entryIds = detail.entries.map((e: { entryId: string }) => e.entryId) as string[];
    const reversed = [...entryIds].reverse();
    expect((await send('PUT', `/playlists/${pid}/order`, alice.auth, { entryIds: reversed })).statusCode).toBe(200);
    const after = (await get(`/playlists/${pid}`, alice.auth)).json();
    expect(after.entries.map((e: { entryId: string }) => e.entryId)).toEqual(reversed);
    // Eintrag entfernen → Positionen lückenlos
    await send('DELETE', `/playlists/${pid}/entries/${reversed[0]}`, alice.auth);
    const after2 = (await get(`/playlists/${pid}`, alice.auth)).json();
    expect(after2.entries.map((e: { position: number }) => e.position)).toEqual([0, 1]);

    await send('PUT', `/library/favorites/${tracks[1]!.id}`, alice.auth);
    const favA = (await get('/library/favorites/ids', alice.auth)).json().ids as string[];
    const favB = (await get('/library/favorites/ids', bob.auth)).json().ids as string[];
    expect(favA).toContain(tracks[1]!.id);
    expect(favB).not.toContain(tracks[1]!.id);

    await send('POST', '/library/history', alice.auth, { trackId: tracks[2]!.id });
    const homeA = (await get('/home', alice.auth)).json();
    const homeB = (await get('/home', bob.auth)).json();
    expect(homeA.recentlyPlayed.map((t: { id: string }) => t.id)).toContain(tracks[2]!.id);
    expect(homeB.recentlyPlayed).toHaveLength(0);
    expect(homeA.newReleases.length).toBeGreaterThan(0);
  });
});

describe('Ersteinrichtung, E-Mail und Passwort vergessen', () => {
  const login = (identifier: string, password: string) => send('POST', '/auth/login', {}, { identifier, password });
  const mails = () => env.app.mailer.sent;
  async function verifiedUser(username: string, email: string, password = 'TestPasswort123') {
    const u = await makeUser(env, username, 'USER', password);
    const before = mails().length;
    const r = await send('POST', '/me/email', u.auth, { email, password });
    expect(r.statusCode).toBe(200);
    expect(mails().length).toBe(before + 1);
    const c = await send('POST', '/auth/email/confirm', {}, { token: tokenFromMail(mails().at(-1)!.text) });
    expect(c.statusCode).toBe(200);
    return u;
  }

  it('Startpasswort: Server erzwingt den Wechsel, altes Passwort ist danach ungültig', async () => {
    const created = await send('POST', '/admin/users', admin.auth, { username: 'neuling', password: 'StartPasswort1' });
    expect(created.statusCode).toBe(201);
    expect(created.json().user.mustChangePassword).toBe(true);
    const l = await login('neuling', 'StartPasswort1');
    expect(l.statusCode).toBe(200);
    expect(l.json().user.mustChangePassword).toBe(true);
    expect(l.json().setup.emailRequired).toBe(true);
    const auth = { authorization: `Bearer ${l.json().accessToken}` };
    const blocked = await get('/library/favorites', auth);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await send('POST', '/me/email', auth, { email: 'n@example.org', password: 'StartPasswort1' })).statusCode).toBe(403);
    expect((await get('/me', auth)).statusCode).toBe(200);

    const same = await send('POST', '/me/setup', auth, { displayName: 'Neu Ling', currentPassword: 'StartPasswort1', newPassword: 'StartPasswort1' });
    expect(same.json().error.code).toBe('SAME_PASSWORD');
    const noName = await send('POST', '/me/setup', auth, { displayName: '   ', currentPassword: 'StartPasswort1', newPassword: 'EigenesPasswort1' });
    expect(noName.json().error.code).toBe('DISPLAY_NAME_REQUIRED');
    const wrong = await send('POST', '/me/setup', auth, { displayName: 'Neu Ling', currentPassword: 'falsch', newPassword: 'EigenesPasswort1' });
    expect(wrong.json().error.code).toBe('WRONG_PASSWORD');
    const ok = await send('POST', '/me/setup', auth, { displayName: 'Neu Ling', currentPassword: 'StartPasswort1', newPassword: 'EigenesPasswort1' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ mustChangePassword: false, displayName: 'Neu Ling' });
    expect((await get('/library/favorites', auth)).statusCode).toBe(200);
    expect((await login('neuling', 'StartPasswort1')).statusCode).toBe(401);
    expect((await login('neuling', 'EigenesPasswort1')).statusCode).toBe(200);
  });

  it('bestehendes Konto ohne E-Mail meldet sich weiter per Anmeldename an und trägt die Adresse nach', async () => {
    const u = await makeUser(env, 'altkonto');
    const me = await get('/me', u.auth);
    expect(me.json().user).toMatchObject({ email: null, emailVerified: false, mustChangePassword: false });
    expect(me.json().setup).toMatchObject({ emailRequired: true, pendingEmail: null });
    expect((await send('POST', '/me/email', u.auth, { email: 'alt@example.org', password: 'falsch' })).json().error.code).toBe('WRONG_PASSWORD');
    expect((await send('POST', '/me/email', u.auth, { email: 'keine-adresse', password: 'TestPasswort123' })).statusCode).toBe(400);
    const r = await send('POST', '/me/email', u.auth, { email: '  Alt@Example.ORG ', password: 'TestPasswort123' });
    expect(r.statusCode).toBe(200);
    expect((await get('/me', u.auth)).json().setup.pendingEmail).toBe('Alt@Example.ORG');
    // Vor der Bestätigung: Anmeldung per E-Mail nicht möglich
    expect((await login('alt@example.org', 'TestPasswort123')).statusCode).toBe(401);
    const token = tokenFromMail(mails().at(-1)!.text);
    expect((await send('POST', '/auth/tokens/check', {}, { token, kind: 'VERIFY_EMAIL' })).json()).toMatchObject({ valid: true });
    const c = await send('POST', '/auth/email/confirm', {}, { token });
    expect(c.statusCode).toBe(200);
    expect((await send('POST', '/auth/email/confirm', {}, { token })).statusCode).toBe(410);
    // Beide Eingaben funktionieren, mit derselben Normalisierung
    expect((await login('ALT@example.org ', 'TestPasswort123')).statusCode).toBe(200);
    expect((await login('AltKonto', 'TestPasswort123')).statusCode).toBe(200);
    expect((await send('POST', '/auth/login', {}, { username: 'altkonto', password: 'TestPasswort123' })).statusCode).toBe(200);
    expect((await login('alt@example.org', 'falsch')).json().error.code).toBe('INVALID_CREDENTIALS');
    // Eindeutigkeit: andere Konten können die Adresse nicht verwenden
    const other = await makeUser(env, 'zweitkonto');
    const dup = await send('POST', '/me/email', other.auth, { email: 'alt@EXAMPLE.org', password: 'TestPasswort123' });
    expect(dup.json().error.code).toBe('EMAIL_TAKEN');
    // Anmeldenamen mit @ sind nicht erlaubt → gemeinsames Feld bleibt eindeutig
    expect((await send('POST', '/admin/users', admin.auth, { username: 'a@b.de', password: 'StartPasswort1' })).statusCode).toBe(400);
  });

  it('Passwort vergessen: neutrale Antwort, Link nur an bestätigte Adresse, Einmal-Token, Sitzungen beendet', async () => {
    const u = await verifiedUser('vergesslich', 'vergesslich@example.org');
    const unverified = await makeUser(env, 'unbestaetigt');
    await send('POST', '/me/email', unverified.auth, { email: 'offen@example.org', password: 'TestPasswort123' });

    const count = mails().length;
    const answers = [];
    for (const identifier of ['gibtsnicht', 'niemand@example.org', 'unbestaetigt', 'offen@example.org']) {
      const r = await send('POST', '/auth/password/forgot', {}, { identifier });
      expect(r.statusCode).toBe(200);
      answers.push(r.json().message);
    }
    await new Promise((r) => setTimeout(r, 150));
    expect(mails().length).toBe(count); // keine Mail ohne bestätigte Adresse

    const r = await send('POST', '/auth/password/forgot', {}, { identifier: 'VERGESSLICH@example.org' });
    answers.push(r.json().message);
    expect(new Set(answers).size).toBe(1); // überall dieselbe Rückmeldung
    await waitFor(() => mails().length === count + 1);
    const resetMail = mails().at(-1)!;
    expect(resetMail.to).toBe('vergesslich@example.org');
    expect(resetMail.text).toContain('/admin/konto/passwort-zuruecksetzen#token=');
    const token = tokenFromMail(resetMail.text);

    // Pro Konto begrenzt: direkte Wiederholung erzeugt keine weitere Mail
    await send('POST', '/auth/password/forgot', {}, { identifier: 'vergesslich' });
    await new Promise((r) => setTimeout(r, 150));
    expect(mails().length).toBe(count + 1);

    expect((await send('POST', '/auth/password/reset', {}, { token, password: 'kurz' })).statusCode).toBe(400);
    // Parallele Einlösung: genau eine Anfrage gewinnt
    const [a, b] = await Promise.all([
      send('POST', '/auth/password/reset', {}, { token, password: 'NeuesPasswort123' }),
      send('POST', '/auth/password/reset', {}, { token, password: 'AnderesPasswort123' }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 410]);
    const winner = a.statusCode === 200 ? 'NeuesPasswort123' : 'AnderesPasswort123';
    expect(mails().at(-1)!.subject).toContain('Passwort geändert');
    // Bereits verwendet → ungültig; alte Sitzung beendet; altes Passwort ungültig
    expect((await send('POST', '/auth/password/reset', {}, { token, password: 'NochEinPasswort1' })).json().error.code).toBe('TOKEN_INVALID');
    expect((await get('/me', u.auth)).statusCode).toBe(401);
    expect((await login('vergesslich', 'TestPasswort123')).statusCode).toBe(401);
    expect((await login('vergesslich@example.org', winner)).statusCode).toBe(200);
  });

  it('abgelaufene Links und weitere offene Links nach einem Reset sind ungültig', async () => {
    await verifiedUser('zweimal', 'zweimal@example.org');
    const user = await env.db.user.findFirstOrThrow({ where: { usernameKey: 'zweimal' } });
    const count = mails().length;
    await send('POST', '/auth/password/forgot', {}, { identifier: 'zweimal' });
    await waitFor(() => mails().length === count + 1);
    const first = tokenFromMail(mails().at(-1)!.text);
    // Zweiten Link anfordern (Mindestabstand simulieren)
    await env.db.emailToken.updateMany({ where: { userId: user.id, kind: 'PASSWORD_RESET' }, data: { createdAt: new Date(Date.now() - 120_000) } });
    await send('POST', '/auth/password/forgot', {}, { identifier: 'zweimal@example.org' });
    await waitFor(() => mails().length === count + 2);
    const second = tokenFromMail(mails().at(-1)!.text);
    expect((await send('POST', '/auth/tokens/check', {}, { token: first, kind: 'PASSWORD_RESET' })).json().valid).toBe(true);
    expect((await send('POST', '/auth/password/reset', {}, { token: second, password: 'ZweitesPasswort1' })).statusCode).toBe(200);
    expect((await send('POST', '/auth/password/reset', {}, { token: first, password: 'ErstesPasswort12' })).statusCode).toBe(410);

    // Abgelaufen
    await env.db.emailToken.updateMany({ where: { userId: user.id }, data: { createdAt: new Date(Date.now() - 7200_000) } });
    await send('POST', '/auth/password/forgot', {}, { identifier: 'zweimal' });
    await waitFor(() => mails().length === count + 4); // + Bestätigung „Passwort geändert“
    const third = tokenFromMail(mails().at(-1)!.text);
    await env.db.emailToken.updateMany({ where: { tokenHash: { not: '' }, userId: user.id, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await send('POST', '/auth/tokens/check', {}, { token: third, kind: 'PASSWORD_RESET' })).json().valid).toBe(false);
    expect((await send('POST', '/auth/password/reset', {}, { token: third, password: 'DrittesPasswort1' })).statusCode).toBe(410);
  });

  it('Admin bearbeitet Anmeldename und Anzeigename getrennt; Konto und Bibliothek bleiben gleich', async () => {
    const u = await makeUser(env, 'umbenennen');
    const track = await env.db.track.findFirstOrThrow({ where: { available: true } });
    await send('PUT', `/library/favorites/${track.id}`, u.auth);
    const r = await send('PATCH', `/admin/users/${u.id}`, admin.auth, { username: 'Umbenannt', displayName: 'Mein Anzeigename' });
    expect(r.statusCode).toBe(200);
    expect(r.json().user).toMatchObject({ id: u.id, username: 'Umbenannt', displayName: 'Mein Anzeigename' });
    expect((await send('PATCH', `/admin/users/${u.id}`, admin.auth, { username: 'ALICE' })).json().error.code).toBe('USERNAME_TAKEN');
    expect((await send('PATCH', `/admin/users/${u.id}`, admin.auth, { username: 'mit@zeichen' })).statusCode).toBe(400);
    expect((await login('umbenennen', 'TestPasswort123')).statusCode).toBe(401);
    const l = await login('umbenannt', 'TestPasswort123');
    expect(l.statusCode).toBe(200);
    expect(l.json().user.id).toBe(u.id);
    const fav = await get('/library/favorites/ids', { authorization: `Bearer ${l.json().accessToken}` });
    expect(fav.json().ids).toContain(track.id);
    // Nur Anzeigename ändern lässt den Anmeldenamen unberührt
    const r2 = await send('PATCH', `/admin/users/${u.id}`, admin.auth, { displayName: null });
    expect(r2.json().user).toMatchObject({ username: 'Umbenannt', displayName: null });
    // Nutzer ergänzt den Anzeigenamen selbst
    const self = await send('PATCH', '/me', { authorization: `Bearer ${l.json().accessToken}` }, { displayName: ' Selbst gewählt ' });
    expect(self.json().user.displayName).toBe('Selbst gewählt');
    // Manueller Admin-Reset bleibt als Ausweichweg und verlangt danach einen Wechsel
    const reset = await send('PATCH', `/admin/users/${u.id}`, admin.auth, { password: 'AdminReset123' });
    expect(reset.json().user.mustChangePassword).toBe(true);
    expect((await login('umbenannt', 'AdminReset123')).json().user.mustChangePassword).toBe(true);
  });
});

describe('Account-Künstler, Künstlerbereich und gebundener Upload', () => {
  const fx = () => path.join(env.root, 'fixtures-studio');
  let carla: Awaited<ReturnType<typeof makeUser>>;
  let dora: Awaited<ReturnType<typeof makeUser>>;

  it('ein eigener Künstler pro Konto – auch bei parallelen Anfragen; vorhandene Katalogkünstler werden nicht übernommen', async () => {
    carla = await makeUser(env, 'carla');
    dora = await makeUser(env, 'dora');
    expect((await get('/studio', carla.auth)).json()).toMatchObject({ artist: null, releases: [] });
    // Name eines vorhandenen Katalogkünstlers → abgelehnt, keine Zuordnung
    expect((await send('POST', '/studio/artist', carla.auth, { name: 'upload künstler' })).json().error.code).toBe('ARTIST_EXISTS');
    // Parallel: genau einer gewinnt
    const results = await Promise.all(['Carla Eins', 'Carla Zwei', 'Carla Drei'].map((name) => send('POST', '/studio/artist', carla.auth, { name })));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409).every((r) => ['ARTIST_ALREADY_OWNED', 'ARTIST_EXISTS'].includes(r.json().error.code))).toBe(true);
    expect(await env.db.artist.count({ where: { ownerUserId: carla.id } })).toBe(1);
    const again = await send('POST', '/studio/artist', carla.auth, { name: 'Carla Vier' });
    expect(again.json().error.code).toBe('ARTIST_ALREADY_OWNED');
    // Folgen macht niemanden zum Eigentümer
    const own = (await get('/studio', carla.auth)).json().artist;
    await send('PUT', `/library/artists/${own.id}`, dora.auth);
    expect((await get('/studio', dora.auth)).json().artist).toBeNull();
    // Admin kann Dora nicht zusätzlich Carlas Künstler zuordnen, wenn Dora schon einen hat
    const doraArtist = (await send('POST', '/studio/artist', dora.auth, { name: 'Dora Band' })).json().artist;
    const assign = await send('PATCH', `/admin/artists/${own.id}`, admin.auth, { ownerUserId: dora.id });
    expect(assign.json().error.code).toBe('ARTIST_ALREADY_OWNED');
    expect(doraArtist.name).toBe('Dora Band');
    // Normale Nutzer dürfen keine Admin-Uploads verwenden
    expect((await get('/admin/uploads/config', carla.auth)).statusCode).toBe(403);
  });

  it('Upload ist fest an den eigenen Künstler gebunden; fremde Uploads und Veröffentlichungen sind tabu', async () => {
    await fs.mkdir(fx(), { recursive: true });
    makeAudio(path.join(fx(), 'c1.flac'), { freq: 610, tags: { title: 'Carlas Song' } });
    makeAudio(path.join(fx(), 'd1.flac'), { freq: 620 });
    makePng(path.join(fx(), 'cover.png'), 'red');
    const own = (await get('/studio', carla.auth)).json().artist;
    const doraArtist = (await get('/studio', dora.auth)).json().artist;
    const up = await uploadFileChunked(env, carla.auth, path.join(fx(), 'c1.flac'), 'AUDIO', undefined, 'studio');
    const cov = await uploadFileChunked(env, carla.auth, path.join(fx(), 'cover.png'), 'IMAGE', undefined, 'studio');
    const doraUp = await uploadFileChunked(env, dora.auth, path.join(fx(), 'd1.flac'), 'AUDIO', undefined, 'studio');
    expect(up.upload.status).toBe('VALIDATED');
    // Fremder Upload ist nicht sichtbar
    expect((await get(`/studio/uploads/${doraUp.upload.id}`, carla.auth)).statusCode).toBe(404);
    const track = (uploadId: string, artistIds: string[]) => ({ uploadId, title: 'Carlas Song', discNumber: 1, trackNumber: 1, artistIds, featuredArtistIds: [] });
    const commit = (body: object) => send('POST', '/studio/releases/commit', carla.auth, { idempotencyKey: crypto.randomUUID(), ...body });
    const newRelease = { mode: 'new', title: 'Carlas Single', type: 'SINGLE', year: 2026, coverUploadId: cov.upload.id };
    // Fremder Künstler als Albumkünstler
    expect((await commit({ artistId: doraArtist.id, release: newRelease, tracks: [track(up.upload.id, [doraArtist.id])] })).statusCode).toBe(403);
    // Eigener Albumkünstler, aber fremder Hauptkünstler
    expect((await commit({ artistId: own.id, release: newRelease, tracks: [track(up.upload.id, [doraArtist.id, own.id])] })).statusCode).toBe(403);
    // Upload einer anderen Person
    expect((await commit({ artistId: own.id, release: newRelease, tracks: [track(doraUp.upload.id, [own.id])] })).statusCode).toBe(404);
    // Korrekt: eigener Hauptkünstler, Mitwirkende erlaubt
    const ok = await commit({ artistId: own.id, release: newRelease, tracks: [{ ...track(up.upload.id, [own.id]), featuredArtistIds: [doraArtist.id] }] });
    expect(ok.statusCode, ok.body).toBe(200);
    const releaseId = ok.json().result.releaseId;
    expect(await exists(path.join(env.config.MUSIC_DIR, own.name, 'Singles', '2026 - Carlas Single', 'audio.flac'))).toBe(true);
    const studio = (await get('/studio', carla.auth)).json();
    expect(studio.releases.map((r: { title: string }) => r.title)).toEqual(['Carlas Single']);
    // Doras Veröffentlichungen/Erweiterungen fremder Releases
    expect((await send('POST', '/studio/releases/commit', dora.auth, { idempotencyKey: crypto.randomUUID(), artistId: doraArtist.id, release: { mode: 'existing', releaseId }, tracks: [track(doraUp.upload.id, [doraArtist.id])] })).statusCode).toBe(404);
    expect((await send('DELETE', `/studio/releases/${releaseId}`, dora.auth)).statusCode).toBe(404);
    expect((await send('PATCH', `/studio/releases/${releaseId}`, dora.auth, { title: 'Gekapert' })).statusCode).toBe(404);
    // Eigentümer bearbeitet und sieht es in der Katalogansicht
    expect((await send('PATCH', `/studio/releases/${releaseId}`, carla.auth, { genre: 'Synthpop' })).json().release.genre).toBe('Synthpop');
    expect((await get(`/releases/${releaseId}`, dora.auth)).json().release.title).toBe('Carlas Single');
  });

  it('eigenen Künstler löschen (Dateien → Papierkorb, Kollaborationen bleiben) und danach neu anlegen', async () => {
    const own = (await get('/studio', carla.auth)).json().artist;
    const doraArtist = (await get('/studio', dora.auth)).json().artist;
    const preview = await get('/studio/artist/delete-preview', carla.auth);
    expect(preview.json()).toMatchObject({ ownReleases: 1, ownTracks: 1 });
    const del = await send('DELETE', '/studio/artist', carla.auth);
    expect(del.statusCode, del.body).toBe(200);
    expect(del.json().movedFiles).toBe(1);
    expect(await env.db.artist.findUnique({ where: { id: own.id } })).toBeNull();
    // Doras Künstler (Mitwirkende) bleibt bestehen (manuell angelegt)
    expect(await env.db.artist.findUnique({ where: { id: doraArtist.id } })).not.toBeNull();
    expect((await get('/studio', carla.auth)).json().artist).toBeNull();
    const fresh = await send('POST', '/studio/artist', carla.auth, { name: 'Carla Neu' });
    expect(fresh.statusCode).toBe(201);
    // Nächster Scan holt nichts zurück
    const s = await runLibraryScan(env.db, env.config);
    expect(s.added).toBe(0);
  });

  it('Dev-Künstler und eigener Künstler stehen als feste Mediathek-Einträge bereit; Kontolöschung behält den Künstler', async () => {
    const dev = (await send('POST', '/admin/artists', admin.auth, { name: 'Dev Band' })).json().artist;
    expect((await send('PATCH', `/admin/artists/${dev.id}`, carla.auth, { isDevArtist: true })).statusCode).toBe(403);
    expect((await send('PATCH', `/admin/artists/${dev.id}`, admin.auth, { isDevArtist: true })).json().artist.isDevArtist).toBe(true);
    const pinned = (await get('/library/pinned', carla.auth)).json();
    expect(pinned.devArtists.map((a: { name: string }) => a.name)).toEqual(['Dev Band']);
    expect(pinned.ownArtist.name).toBe('Carla Neu');
    expect((await get('/library/pinned', bob.auth)).json().ownArtist).toBeNull();
    const list = (await get('/admin/artists?q=carla', admin.auth)).json().items;
    expect(list[0].owner.username).toBe('carla');
    // Konto löschen → Künstler bleibt im Katalog, ohne Eigentümer
    const carlaArtist = await env.db.artist.findFirstOrThrow({ where: { ownerUserId: carla.id } });
    expect((await send('DELETE', '/me', carla.auth, { password: 'TestPasswort123' })).statusCode).toBe(200);
    expect((await env.db.artist.findUniqueOrThrow({ where: { id: carlaArtist.id } })).ownerUserId).toBeNull();
  });
});

describe('Playlist-Sichtbarkeit und Rollen', () => {
  it('private Playlists bleiben privat, öffentliche sind per Link lesbar, aber nur vom Besitzer änderbar', async () => {
    const track = await env.db.track.findFirstOrThrow({ where: { available: true } });
    const created = await send('POST', '/playlists', alice.auth, { name: 'Alices Mix', trackIds: [track.id] });
    const id = created.json().playlist.id;
    expect(created.json().playlist.visibility).toBe('PRIVATE');
    expect((await get(`/playlists/${id}`, bob.auth)).statusCode).toBe(404);
    expect((await send('PATCH', `/playlists/${id}`, bob.auth, { visibility: 'PUBLIC' })).statusCode).toBe(404);
    expect((await send('PATCH', `/playlists/${id}`, alice.auth, { visibility: 'PUBLIC' })).json().playlist.visibility).toBe('PUBLIC');
    const seen = await get(`/playlists/${id}`, bob.auth);
    expect(seen.statusCode).toBe(200);
    expect(seen.json().playlist).toMatchObject({ isOwner: false, visibility: 'PUBLIC', owner: { id: alice.id } });
    expect(seen.json().entries).toHaveLength(1);
    // Nur lesen: keine Änderungen durch andere
    expect((await send('POST', `/playlists/${id}/tracks`, bob.auth, { trackIds: [track.id] })).statusCode).toBe(404);
    expect((await send('DELETE', `/playlists/${id}/entries/${seen.json().entries[0].entryId}`, bob.auth)).statusCode).toBe(404);
    expect((await send('PUT', `/playlists/${id}/order`, bob.auth, { entryIds: [] })).statusCode).toBe(404);
    expect((await send('DELETE', `/playlists/${id}`, bob.auth)).statusCode).toBe(404);
    // Nicht in Bobs eigener Liste/Suche
    expect((await get('/playlists', bob.auth)).json().items.map((p: { id: string }) => p.id)).not.toContain(id);
    // Zurück auf privat → bereits geteilter Link wirkt sofort nicht mehr
    await send('PATCH', `/playlists/${id}`, alice.auth, { visibility: 'PRIVATE' });
    expect((await get(`/playlists/${id}`, bob.auth)).statusCode).toBe(404);
    expect((await get(`/playlists/${id}`, alice.auth)).json().playlist.isOwner).toBe(true);
    // Gelöschte Playlist → 404
    await send('DELETE', `/playlists/${id}`, alice.auth);
    expect((await get(`/playlists/${id}`, alice.auth)).statusCode).toBe(404);
  });

  it('Hörverlauf nimmt Wiedergaben aus Autoplay und geteilten Song-Links an', async () => {
    const track = await env.db.track.findFirstOrThrow({ where: { available: true } });
    for (const contextType of ['autoplay', 'track']) {
      expect((await send('POST', '/library/history', alice.auth, { trackId: track.id, contextType })).statusCode).toBe(200);
    }
  });

  it('bestehende Playlists ohne Einstellung sind privat (Migrationsstandard)', async () => {
    const p = await env.db.playlist.create({ data: { ownerId: alice.id, name: 'Alt', searchText: 'alt' } });
    expect(p.visibility).toBe('PRIVATE');
  });

  it('Admin macht Benutzer zum Admin – wirkt sofort mit der bestehenden Sitzung', async () => {
    const eve = await makeUser(env, 'eve');
    expect((await get('/admin/stats', eve.auth)).statusCode).toBe(403);
    expect((await send('PATCH', `/admin/users/${eve.id}`, admin.auth, { role: 'ADMIN' })).json().user.role).toBe('ADMIN');
    expect((await get('/admin/stats', eve.auth)).statusCode).toBe(200);
    expect((await get('/me', eve.auth)).json().user.role).toBe('ADMIN');
    await send('PATCH', `/admin/users/${eve.id}`, admin.auth, { role: 'USER' });
    expect((await get('/admin/stats', eve.auth)).statusCode).toBe(403);
  });
});

describe('Domain-Zuordnungsdateien', () => {
  it('apple-app-site-association und assetlinks.json als JSON', async () => {
    const aasa = await env.app.inject({ method: 'GET', url: '/.well-known/apple-app-site-association' });
    expect(aasa.statusCode).toBe(200);
    expect(aasa.headers['content-type']).toContain('application/json');
    const details = aasa.json().applinks.details[0];
    expect(details.appIDs).toEqual(['LWL7HM459L.me.thedemonlord333.demonify']);
    expect(details.components).toContainEqual({ '/': '/track/*' });
    expect(details.components).toContainEqual({ '/': '/playlist/*' });
    expect(details.components).toContainEqual({ '/': '/api/*', exclude: true });
    const al = await env.app.inject({ method: 'GET', url: '/.well-known/assetlinks.json' });
    expect(al.json()).toEqual([]); // ohne Fingerabdruck keine Verknüpfung
    // Zweite App-Instanz mit Fingerabdruck (gleiche Datenbank, ohne Zurücksetzen)
    const app2 = await buildApp({ ...env.config, ANDROID_CERT_SHA256: ['AA:BB:CC'] }, env.db, { logger: false, startWorker: false });
    try {
      const al2 = await app2.inject({ method: 'GET', url: '/.well-known/assetlinks.json' });
      expect(al2.json()[0].target).toEqual({ namespace: 'android_app', package_name: 'me.thedemonlord333.demonify', sha256_cert_fingerprints: ['AA:BB:CC'] });
    } finally {
      await app2.close();
    }
  });
});

describe('Konten löschen', () => {
  it('Benutzer löscht eigenes Konto nur mit richtigem Passwort; private Daten und Sitzungen verschwinden, Bibliothek bleibt', async () => {
    const u = await makeUser(env, 'loeschmich');
    const track = await env.db.track.findFirstOrThrow();
    const tracksBefore = await env.db.track.count();
    await send('POST', '/playlists', u.auth, { name: 'Weg damit', trackIds: [track.id] });
    await send('PUT', `/library/favorites/${track.id}`, u.auth);
    await send('POST', '/library/history', u.auth, { trackId: track.id });

    const wrong = await env.app.inject({ method: 'DELETE', url: `${API}/me`, headers: u.auth, payload: { password: 'falschfalsch' } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe('WRONG_PASSWORD');

    const ok = await env.app.inject({ method: 'DELETE', url: `${API}/me`, headers: u.auth, payload: { password: 'TestPasswort123' } });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(await env.db.user.count({ where: { id: u.id } })).toBe(0);
    expect(await env.db.playlist.count({ where: { ownerId: u.id } })).toBe(0);
    expect(await env.db.favoriteTrack.count({ where: { userId: u.id } })).toBe(0);
    expect(await env.db.playHistory.count({ where: { userId: u.id } })).toBe(0);
    expect(await env.db.session.count({ where: { userId: u.id } })).toBe(0);
    expect(await env.db.track.count()).toBe(tracksBefore);
    expect((await get('/me', u.auth)).statusCode).toBe(401);
    expect((await send('POST', '/auth/refresh', {}, { refreshToken: u.refreshToken })).statusCode).toBe(401);
    expect((await send('POST', '/auth/login', {}, { username: 'loeschmich', password: 'TestPasswort123' })).statusCode).toBe(401);
  });

  it('Letzter aktiver Administrator kann sich nicht selbst löschen', async () => {
    const admins = await env.db.user.findMany({ where: { role: 'ADMIN', disabledAt: null, id: { not: admin.id } } });
    for (const a of admins) await env.db.user.update({ where: { id: a.id }, data: { role: 'USER' } });
    const res = await env.app.inject({ method: 'DELETE', url: `${API}/me`, headers: admin.auth, payload: { password: 'TestPasswort123' } });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('LAST_ADMIN');
  });

  it('Administrator löscht andere Konten; normale Benutzer dürfen das nicht', async () => {
    const victim = await makeUser(env, 'opfer');
    expect((await send('DELETE', `/admin/users/${victim.id}`, alice.auth)).statusCode).toBe(403);
    const res = await send('DELETE', `/admin/users/${victim.id}`, admin.auth);
    expect(res.statusCode, res.body).toBe(200);
    expect(await env.db.user.count({ where: { id: victim.id } })).toBe(0);
    expect((await get('/me', victim.auth)).statusCode).toBe(401);
    expect((await send('DELETE', `/admin/users/${admin.id}`, admin.auth)).statusCode).toBe(400);
    expect((await send('DELETE', `/admin/users/${victim.id}`, admin.auth)).statusCode).toBe(404);
  });
});
