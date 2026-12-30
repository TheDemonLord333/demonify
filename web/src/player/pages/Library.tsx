import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, errorMessage, RELEASE_TYPE_LABEL } from '../../lib/api';
import { useWeb } from '../context';
import { libraryView, type LibraryFilter, type LibraryOrder, type LibrarySource } from '../library';
import type { Artist, PlaylistSummary, Release } from '../types';
import { ErrorState, Img, Loading } from '../ui';

type Page<T> = { items: T[]; nextOffset: number | null };

async function all<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let offset: number | null = 0;
  while (offset !== null && out.length < 5000) {
    const r: Page<T> = await api<Page<T>>(`${path}${path.includes('?') ? '&' : '?'}offset=${offset}&limit=100`);
    out.push(...r.items);
    offset = r.nextOffset;
  }
  return out;
}

/** Mediathek: ohne Filter alles gemeinsam; der Filter steht in der URL (?filter=…) */
export function LibraryPage() {
  const { libraryVersion, favorites } = useWeb();
  const [params, setParams] = useSearchParams();
  const filter = (params.get('filter') as LibraryFilter | null) ?? null;
  const [order, setOrder] = useState<LibraryOrder>('recent');
  const [src, setSrc] = useState<LibrarySource | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<{ devArtists: Artist[]; ownArtist: Artist | null }>('/library/pinned'),
      api<{ items: PlaylistSummary[] }>('/playlists'),
      all<Release & { savedAt?: string }>('/library/releases'),
      all<Artist & { followedAt?: string }>('/library/artists'),
    ])
      .then(([pinned, pl, releases, artists]) => setSrc({ ...pinned, favoritesCount: 0, playlists: pl.items, releases, artists }))
      .catch((e) => setError(errorMessage(e)));
  }, [libraryVersion]);

  const setFilter = (f: LibraryFilter | null) => setParams(f ? { filter: f } : {}, { replace: true });
  if (error) return <ErrorState error={error} />;
  if (!src) return <Loading />;
  const items = libraryView({ ...src, favoritesCount: favorites.size }, filter, order);
  const labels: Record<LibraryFilter, string> = { playlists: 'Playlists', albums: 'Alben', artists: 'Künstler' };

  return (
    <div className="p-page">
      <div className="p-section-head">
        <h1>Mediathek</h1>
        <select value={order} onChange={(e) => setOrder(e.target.value as LibraryOrder)} aria-label="Sortierung">
          <option value="recent">Zuletzt</option>
          <option value="name">Name</option>
        </select>
      </div>
      <div className="p-chips" role="group" aria-label="Filter">
        {filter && (
          <button className="p-chip clear" onClick={() => setFilter(null)} aria-label="Filter aufheben">
            ✕
          </button>
        )}
        {(Object.keys(labels) as LibraryFilter[]).map((f) => (
          <button key={f} className={`p-chip ${filter === f ? 'on' : ''}`} aria-pressed={filter === f} onClick={() => setFilter(filter === f ? null : f)}>
            {labels[f]}
          </button>
        ))}
      </div>
      <div className="p-rows">
        {items.map((i) => {
          switch (i.kind) {
            case 'devArtist':
            case 'ownArtist':
            case 'artist':
              return (
                <Link key={`a-${i.artist.id}`} className="p-row" to={`/artist/${i.artist.id}`}>
                  <Img id={i.artist.imageId} size="thumb" round icon="☺" />
                  <span>
                    <strong>{i.artist.name}</strong>
                    <span className="p-muted">{i.kind === 'devArtist' ? 'Dev-Künstler' : i.kind === 'ownArtist' ? 'Dein Künstler' : 'Künstler'}</span>
                  </span>
                  {i.kind !== 'artist' && <span className="badge primary">{i.kind === 'devArtist' ? 'Dev' : 'Du'}</span>}
                </Link>
              );
            case 'favorites':
              return (
                <Link key="fav" className="p-row" to="/favorites">
                  <div className="p-img fav">♥</div>
                  <span>
                    <strong>Lieblingssongs</strong>
                    <span className="p-muted">Playlist · {i.count} Songs</span>
                  </span>
                </Link>
              );
            case 'playlist':
              return (
                <Link key={`p-${i.playlist.id}`} className="p-row" to={`/playlist/${i.playlist.id}`}>
                  <Img id={i.playlist.coverImageIds?.[0]} size="thumb" icon="≡" />
                  <span>
                    <strong>{i.playlist.name}</strong>
                    <span className="p-muted">
                      Playlist · {i.playlist.trackCount} Songs{i.playlist.visibility === 'PUBLIC' ? ' · öffentlich' : ''}
                    </span>
                  </span>
                </Link>
              );
            case 'release':
              return (
                <Link key={`r-${i.release.id}`} className="p-row" to={`/album/${i.release.id}`}>
                  <Img id={i.release.coverImageId} size="thumb" />
                  <span>
                    <strong>{i.release.title}</strong>
                    <span className="p-muted">
                      {RELEASE_TYPE_LABEL[i.release.type]} · {i.release.albumArtist.name}
                    </span>
                  </span>
                </Link>
              );
          }
        })}
        {filter && items.length === 0 && (
          <p className="p-muted p-pad">
            {filter === 'albums' ? 'Noch keine Alben gespeichert.' : filter === 'artists' ? 'Du folgst noch keinen Künstlern.' : 'Noch keine Playlists.'}
          </p>
        )}
      </div>
      <p className="p-muted p-small">Downloads für die Offline-Wiedergabe gibt es nur in der App.</p>
    </div>
  );
}
