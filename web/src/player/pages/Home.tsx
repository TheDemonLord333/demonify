import { useApi } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import type { HomeData } from '../types';
import { ArtistCard, Cards, ErrorState, Loading, PlaylistCard, ReleaseCard, Section, TrackList } from '../ui';

export function HomePage() {
  const { user } = useAuth();
  const home = useApi<HomeData>('/home');
  const hour = new Date().getHours();
  const greet = hour < 11 ? 'Guten Morgen' : hour < 18 ? 'Hallo' : 'Guten Abend';
  if (home.error) return <ErrorState error={home.error} onRetry={home.reload} />;
  if (!home.data) return <Loading />;
  const d = home.data;
  return (
    <div className="p-page">
      <h1>
        {greet}, {user?.displayName || user?.username}
      </h1>
      {d.recentlyPlayed.length > 0 && (
        <Section title="Zuletzt gehört">
          <TrackList tracks={d.recentlyPlayed.slice(0, 8)} contextType="queue" />
        </Section>
      )}
      {d.newReleases.length > 0 && (
        <Section title="Neu in Demonify">
          <Cards>
            {d.newReleases.map((r) => (
              <ReleaseCard key={r.id} r={r} />
            ))}
          </Cards>
        </Section>
      )}
      {d.playlists.length > 0 && (
        <Section title="Deine Playlists">
          <Cards>
            {d.playlists.map((p) => (
              <PlaylistCard key={p.id} p={p} />
            ))}
          </Cards>
        </Section>
      )}
      {d.followedArtists.length > 0 && (
        <Section title="Gefolgte Künstler">
          <Cards>
            {d.followedArtists.map((a) => (
              <ArtistCard key={a.id} a={a} />
            ))}
          </Cards>
        </Section>
      )}
      {!d.recentlyPlayed.length && !d.newReleases.length && <p className="p-muted">Noch keine Musik in der Bibliothek.</p>}
    </div>
  );
}
