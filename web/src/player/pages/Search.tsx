import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, errorMessage } from '../../lib/api';
import { useDebounced } from '../../lib/hooks';
import type { SearchResult } from '../types';
import { ArtistCard, Cards, PlaylistCard, ReleaseCard, Section, TrackList } from '../ui';

/** Live-Suche ab dem ersten Buchstaben; der Suchbegriff steht in der URL (Neuladen/Zurück funktionieren) */
export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const dq = useDebounced(q, 180);
  const [res, setRes] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const term = dq.trim();
    setParams(term ? { q: term } : {}, { replace: true });
    if (!term) {
      setRes(null);
      return;
    }
    const ctrl = new AbortController();
    api<SearchResult>(`/search?q=${encodeURIComponent(term)}&limit=10`, { signal: ctrl.signal })
      .then((r) => {
        setRes(r);
        setError(null);
      })
      .catch((e) => (e as Error).name !== 'AbortError' && setError(errorMessage(e)));
    return () => ctrl.abort();
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps

  const empty = res && !res.tracks.total && !res.artists.total && !res.releases.total && !res.playlists.total;
  return (
    <div className="p-page">
      <h1>Suche</h1>
      <input
        className="p-search"
        type="search"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Songs, Künstler, Alben, Playlists"
        aria-label="Suchbegriff"
      />
      {error && <div className="alert error">{error}</div>}
      {empty && <p className="p-muted">Keine Treffer für „{res.query}“.</p>}
      {res && res.tracks.items.length > 0 && (
        <Section title="Songs">
          <TrackList tracks={res.tracks.items} contextType="search" />
        </Section>
      )}
      {res && res.artists.items.length > 0 && (
        <Section title="Künstler">
          <Cards>
            {res.artists.items.map((a) => (
              <ArtistCard key={a.id} a={a} />
            ))}
          </Cards>
        </Section>
      )}
      {res && res.releases.items.length > 0 && (
        <Section title="Alben, EPs & Singles">
          <Cards>
            {res.releases.items.map((r) => (
              <ReleaseCard key={r.id} r={r} />
            ))}
          </Cards>
        </Section>
      )}
      {res && res.playlists.items.length > 0 && (
        <Section title="Deine Playlists">
          <Cards>
            {res.playlists.items.map((p) => (
              <PlaylistCard key={p.id} p={p} />
            ))}
          </Cards>
        </Section>
      )}
    </div>
  );
}
