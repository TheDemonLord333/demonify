import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, errorMessage, RELEASE_TYPE_LABEL } from '../../lib/api';
import { formatDuration } from '../../lib/format';
import { useWeb, usePlayerState } from '../context';
import { artistLine, type ArtistDetail, type PlaylistDetail, type ReleaseDetail, type Track } from '../types';
import { Cards, ErrorState, Heart, Hero, Img, Loading, NotFound, OpenInApp, PlayButton, ReleaseCard, Section, ShareButton, TrackList } from '../ui';

/** Lädt eine Detailansicht; 404 → „nicht gefunden“ (gelöscht, privat oder falscher Link) */
function useDetail<T>(path: string, version = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    setData(null);
    setError(null);
    setMissing(false);
    api<T>(path, { signal: ctrl.signal })
      .then(setData)
      .catch((e) => {
        if ((e as Error).name === 'AbortError') return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
        else setError(errorMessage(e));
      });
    return () => ctrl.abort();
  }, [path, version, tick]);
  return { data, error, missing, reload: () => setTick((t) => t + 1), setData };
}

function usePlayingContext(ids: string[]) {
  const st = usePlayerState();
  const cur = st.queue[st.index];
  return !!cur && ids.includes(cur.id) && st.playing;
}

export function ArtistPage() {
  const { id = '' } = useParams();
  const { player, bumpLibrary } = useWeb();
  const d = useDetail<ArtistDetail>(`/artists/${id}`);
  const playing = usePlayingContext(d.data?.topTracks.map((t) => t.id) ?? []);
  if (d.missing) return <NotFound what="Künstler" />;
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Loading />;
  const { artist, topTracks, releases, appearsOn, following } = d.data;
  const follow = async () => {
    await api(`/library/artists/${artist.id}`, { method: following ? 'DELETE' : 'PUT' });
    d.setData({ ...d.data!, following: !following });
    bumpLibrary();
  };
  return (
    <div className="p-page">
      <Hero
        round
        img={<Img id={artist.imageId} size="large" round icon="☺" />}
        label="Künstler"
        title={artist.name}
        actions={
          <>
            {topTracks.length > 0 && <PlayButton playing={playing} onClick={() => (playing ? player.pause() : player.playTracks(topTracks, 0, { contextType: 'artist', contextId: artist.id }))} />}
            <button className={`btn ${following ? '' : 'primary'}`} onClick={() => void follow()}>
              {following ? 'Folge ich' : 'Folgen'}
            </button>
            <ShareButton kind="artist" id={artist.id} title={artist.name} />
            <OpenInApp kind="artist" id={artist.id} />
          </>
        }
      >
        {d.data.trackCount} Songs
      </Hero>
      {topTracks.length > 0 && (
        <Section title="Beliebt">
          <TrackList tracks={topTracks} contextType="artist" contextId={artist.id} />
        </Section>
      )}
      {(['ALBUM', 'EP', 'SINGLE'] as const).map((type) => {
        const list = releases.filter((r) => r.type === type);
        if (!list.length) return null;
        return (
          <Section key={type} title={{ ALBUM: 'Alben', EP: 'EPs', SINGLE: 'Singles' }[type]}>
            <Cards>
              {list.map((r) => (
                <ReleaseCard key={r.id} r={r} showArtist={false} />
              ))}
            </Cards>
          </Section>
        );
      })}
      {appearsOn.length > 0 && (
        <Section title="Mitwirkend bei">
          <Cards>
            {appearsOn.map((r) => (
              <ReleaseCard key={r.id} r={r} />
            ))}
          </Cards>
        </Section>
      )}
      {!topTracks.length && !releases.length && <p className="p-muted">Noch keine Veröffentlichungen.</p>}
    </div>
  );
}

export function AlbumPage() {
  const { id = '' } = useParams();
  const { player, bumpLibrary } = useWeb();
  const d = useDetail<ReleaseDetail>(`/releases/${id}`);
  const playing = usePlayingContext(d.data?.tracks.map((t) => t.id) ?? []);
  if (d.missing) return <NotFound what="Album" />;
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Loading />;
  const { release, tracks, saved } = d.data;
  const save = async () => {
    await api(`/library/releases/${release.id}`, { method: saved ? 'DELETE' : 'PUT' });
    d.setData({ ...d.data!, saved: !saved });
    bumpLibrary();
  };
  return (
    <div className="p-page">
      <Hero
        img={<Img id={release.coverImageId} size="large" />}
        label={RELEASE_TYPE_LABEL[release.type]}
        title={release.title}
        actions={
          <>
            <PlayButton playing={playing} onClick={() => (playing ? player.pause() : player.playTracks(tracks, 0, { contextType: 'release', contextId: release.id }))} />
            <button className="btn" onClick={() => player.playTracks(tracks, 0, { shuffle: true, contextType: 'release', contextId: release.id })}>
              Zufällig
            </button>
            <button className={`btn ${saved ? '' : 'primary'}`} onClick={() => void save()}>
              {saved ? 'Gespeichert ✓' : 'Speichern'}
            </button>
            <ShareButton kind="album" id={release.id} title={release.title} />
            <OpenInApp kind="album" id={release.id} />
          </>
        }
      >
        <Link to={`/artist/${release.albumArtist.id}`}>{release.albumArtist.name}</Link>
        {[release.year, release.genre, `${tracks.length} Songs`, formatDuration(release.durationMs)].filter(Boolean).map((x) => ` · ${x}`)}
      </Hero>
      <TrackList tracks={tracks} contextType="release" contextId={release.id} showAlbum={false} showCover={tracks.some((t) => t.hasOwnCover)} numbered />
    </div>
  );
}

/** Einzelner Song (Ziel geteilter Links /track/{id}) */
export function TrackPage() {
  const { id = '' } = useParams();
  const { player } = useWeb();
  const st = usePlayerState();
  const d = useDetail<{ track: Track }>(`/tracks/${id}`);
  if (d.missing) return <NotFound what="Song" />;
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Loading />;
  const t = d.data.track;
  const active = st.queue[st.index]?.id === t.id;
  return (
    <div className="p-page">
      <Hero
        img={<Img id={t.coverImageId ?? t.release.coverImageId} size="large" />}
        label="Song"
        title={t.title}
        actions={
          <>
            <PlayButton
              playing={active && st.playing}
              onClick={() => (active ? player.toggle() : player.playTracks([t], 0, { contextType: 'track', contextId: t.id }))}
            />
            <Heart trackId={t.id} />
            <ShareButton kind="track" id={t.id} title={t.title} />
            <OpenInApp kind="track" id={t.id} />
          </>
        }
      >
        {artistLine(t)} · <Link to={`/album/${t.release.id}`}>{t.release.title}</Link> · {formatDuration(t.durationMs)}
        {!t.available && <div className="alert error">Die Audiodatei ist derzeit nicht verfügbar.</div>}
      </Hero>
    </div>
  );
}

export function PlaylistPage() {
  const { id = '' } = useParams();
  const { player, bumpLibrary, libraryVersion, toast } = useWeb();
  const nav = useNavigate();
  const d = useDetail<PlaylistDetail>(`/playlists/${id}`, libraryVersion);
  const playing = usePlayingContext(d.data?.entries.map((e) => e.track.id) ?? []);
  if (d.missing) return <NotFound what="Playlist" />;
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Loading />;
  const { playlist: p, entries } = d.data;
  const tracks = entries.map((e) => e.track);
  const patch = async (body: object) => {
    try {
      await api(`/playlists/${p.id}`, { method: 'PATCH', body });
      bumpLibrary();
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  return (
    <div className="p-page">
      <Hero
        img={<Img id={p.coverImageIds?.[0]} size="large" icon="≡" />}
        label={p.visibility === 'PUBLIC' ? 'Öffentliche Playlist' : 'Private Playlist'}
        title={p.name}
        actions={
          <>
            {tracks.length > 0 && (
              <PlayButton playing={playing} onClick={() => (playing ? player.pause() : player.playTracks(tracks, 0, { contextType: 'playlist', contextId: p.id }))} />
            )}
            {p.isOwner && (
              <>
                <label className="p-toggle" title="Öffentlich: alle angemeldeten Demonify-Nutzer mit dem Link können sie ansehen und abspielen">
                  <input type="checkbox" checked={p.visibility === 'PUBLIC'} onChange={(e) => void patch({ visibility: e.target.checked ? 'PUBLIC' : 'PRIVATE' })} />
                  Öffentlich
                </label>
                <button
                  className="btn"
                  onClick={() => {
                    const name = prompt('Neuer Name der Playlist:', p.name);
                    if (name?.trim()) void patch({ name: name.trim() });
                  }}
                >
                  Umbenennen
                </button>
                <button
                  className="btn danger"
                  onClick={async () => {
                    if (!confirm(`Playlist „${p.name}“ löschen?`)) return;
                    await api(`/playlists/${p.id}`, { method: 'DELETE' });
                    bumpLibrary();
                    nav('/library');
                  }}
                >
                  Löschen
                </button>
              </>
            )}
            {(p.visibility === 'PUBLIC' || p.isOwner) && <ShareButton kind="playlist" id={p.id} title={p.name} />}
            <OpenInApp kind="playlist" id={p.id} />
          </>
        }
      >
        {p.isOwner ? 'Deine Playlist' : `von ${p.owner.name}`} · {entries.length} Songs · {formatDuration(p.durationMs)}
        {p.isOwner && p.visibility === 'PRIVATE' && <div className="p-small">Privat: Nur du kannst diese Playlist sehen – auch mit dem Link.</div>}
      </Hero>
      {entries.length === 0 && <p className="p-muted">Noch keine Songs. Füge Songs über das Menü „⋯“ hinzu.</p>}
      <TrackList
        tracks={tracks}
        contextType="playlist"
        contextId={p.id}
        extraMenu={
          p.isOwner
            ? (_t, i) => (
                <button
                  role="menuitem"
                  onClick={async () => {
                    await api(`/playlists/${p.id}/entries/${entries[i]!.entryId}`, { method: 'DELETE' });
                    bumpLibrary();
                  }}
                >
                  Aus Playlist entfernen
                </button>
              )
            : undefined
        }
      />
    </div>
  );
}

export function FavoritesPage() {
  const { player, libraryVersion } = useWeb();
  const d = useDetail<{ items: Track[] }>('/library/favorites?limit=100', libraryVersion);
  if (d.error) return <ErrorState error={d.error} onRetry={d.reload} />;
  if (!d.data) return <Loading />;
  const tracks = d.data.items;
  return (
    <div className="p-page">
      <Hero
        img={<div className="p-img fav big">♥</div>}
        label="Playlist"
        title="Lieblingssongs"
        actions={tracks.length > 0 && <PlayButton onClick={() => player.playTracks(tracks, 0, { contextType: 'favorites' })} />}
      >
        {tracks.length} Songs
      </Hero>
      {tracks.length === 0 ? <p className="p-muted">Tippe bei einem Song auf ♡, um ihn hier zu sammeln.</p> : <TrackList tracks={tracks} contextType="favorites" />}
    </div>
  );
}
