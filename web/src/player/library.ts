import type { Artist, PlaylistSummary, Release } from './types';

/** Kategorien der Mediathek (null = Gesamtansicht) – wie in der App */
export type LibraryFilter = 'playlists' | 'albums' | 'artists';
export type LibraryOrder = 'recent' | 'name';

export type LibraryItem =
  | { kind: 'devArtist'; artist: Artist }
  | { kind: 'ownArtist'; artist: Artist }
  | { kind: 'favorites'; count: number }
  | { kind: 'playlist'; playlist: PlaylistSummary; at: string | null }
  | { kind: 'release'; release: Release; at: string | null }
  | { kind: 'artist'; artist: Artist; at: string | null };

export interface LibrarySource {
  devArtists: Artist[];
  ownArtist: Artist | null;
  favoritesCount: number;
  playlists: PlaylistSummary[];
  releases: Array<Release & { savedAt?: string }>;
  artists: Array<Artist & { followedAt?: string }>;
}

const category = (i: LibraryItem): LibraryFilter =>
  i.kind === 'playlist' || i.kind === 'favorites' ? 'playlists' : i.kind === 'release' ? 'albums' : 'artists';

/**
 * Reihenfolge: 1. Dev-Künstler, 2. eigener Account-Künstler, 3. Lieblingssongs, 4. Downloads (nur App),
 * 5. alle weiteren Einträge im bisherigen Sortierverhalten. Jeder Künstler erscheint nur einmal – in der
 * höchsten zutreffenden Kategorie (z. B. eigener Künstler, dem man auch folgt). Filter blenden nur Kategorien aus.
 */
export function libraryView(src: LibrarySource, filter: LibraryFilter | null = null, order: LibraryOrder = 'recent'): LibraryItem[] {
  const seen = new Set<string>();
  const pinned: LibraryItem[] = [];
  for (const a of src.devArtists) {
    if (seen.has(a.id)) continue;
    seen.add(a.id);
    pinned.push({ kind: 'devArtist', artist: a });
  }
  if (src.ownArtist && !seen.has(src.ownArtist.id)) {
    seen.add(src.ownArtist.id);
    pinned.push({ kind: 'ownArtist', artist: src.ownArtist });
  }
  pinned.push({ kind: 'favorites', count: src.favoritesCount });
  const rest: LibraryItem[] = [
    ...src.playlists.map((p) => ({ kind: 'playlist' as const, playlist: p, at: p.updatedAt ?? null })),
    ...src.releases.map((r) => ({ kind: 'release' as const, release: r, at: r.savedAt ?? null })),
    ...src.artists.filter((a) => !seen.has(a.id)).map((a) => ({ kind: 'artist' as const, artist: a, at: a.followedAt ?? null })),
  ];
  const name = (i: LibraryItem) => (i.kind === 'playlist' ? i.playlist.name : i.kind === 'release' ? i.release.title : 'artist' in i ? i.artist.name : '');
  const sorted =
    order === 'name'
      ? [...rest].sort((a, b) => name(a).localeCompare(name(b), 'de'))
      : rest
          .map((i, idx) => ({ i, idx }))
          .sort((a, b) => {
            const ta = 'at' in a.i && a.i.at ? Date.parse(a.i.at) : 0;
            const tb = 'at' in b.i && b.i.at ? Date.parse(b.i.at) : 0;
            return tb - ta || a.idx - b.idx;
          })
          .map((x) => x.i);
  const all = [...pinned, ...sorted];
  return filter ? all.filter((i) => category(i) === filter) : all;
}
