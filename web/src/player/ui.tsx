import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, errorMessage, imageUrl, RELEASE_TYPE_LABEL } from '../lib/api';
import { formatDuration } from '../lib/format';
import { Modal } from '../components/ui';
import { useWeb, usePlayerState } from './context';
import { artistLine, type Artist, type PlaylistSummary, type Release, type Track } from './types';

export const SITE = typeof location !== 'undefined' ? location.origin : 'https://demonify.thedemonlord333.me';

/** Stabile, teilbare Links (gleiche Pfade öffnen die App über Universal/App Links) */
export const shareUrl = (kind: 'track' | 'album' | 'playlist' | 'artist', id: string) => `${SITE}/${kind}/${id}`;

export function Img({ id, size = 'small', alt = '', round, className = '', icon = '♪' }: { id: string | null | undefined; size?: 'thumb' | 'small' | 'medium' | 'large'; alt?: string; round?: boolean; className?: string; icon?: string }) {
  const [failed, setFailed] = useState(false);
  const src = imageUrl(id, size);
  if (!src || failed) {
    return (
      <div className={`p-img placeholder ${round ? 'round' : ''} ${className}`} aria-hidden={!alt} role={alt ? 'img' : undefined} aria-label={alt || undefined}>
        {icon}
      </div>
    );
  }
  return <img className={`p-img ${round ? 'round' : ''} ${className}`} src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
}

export function Loading() {
  return <div className="p-muted p-pad">Lade …</div>;
}

export function ErrorState({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="p-empty">
      <p>{error}</p>
      {onRetry && (
        <button className="btn" onClick={onRetry}>
          Erneut versuchen
        </button>
      )}
    </div>
  );
}

export function NotFound({ what }: { what: string }) {
  return (
    <div className="p-empty">
      <h2>{what} nicht gefunden</h2>
      <p className="p-muted">Der Inhalt wurde entfernt, ist privat oder der Link ist falsch.</p>
      <Link className="btn" to="/">
        Zur Startseite
      </Link>
    </div>
  );
}

/** Teilen: Systemdialog (Handy, wo verfügbar) oder Link kopieren */
export function ShareButton({ kind, id, title, compact }: { kind: 'track' | 'album' | 'playlist' | 'artist'; id: string; title: string; compact?: boolean }) {
  const { toast } = useWeb();
  const share = async () => {
    const url = shareUrl(kind, id);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ title, url });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Link kopiert');
    } catch {
      prompt('Link zum Kopieren:', url);
    }
  };
  return (
    <button className={`btn ${compact ? 'small ghost' : ''}`} onClick={share} title="Teilen" aria-label="Teilen">
      ⤴ {compact ? '' : 'Teilen'}
    </button>
  );
}

/** Für eine spätere Desktop-App: „In Demonify öffnen“ nur, wenn der Nutzer eine Linkbehandlung eingerichtet hat */
export function OpenInApp({ kind, id }: { kind: 'track' | 'album' | 'playlist' | 'artist'; id: string }) {
  let enabled = false;
  try {
    enabled = localStorage.getItem('dmf.desktopLinks') === '1';
  } catch {
    /* */
  }
  if (!enabled) return null;
  return (
    <a className="btn" href={`demonify://${kind}/${id}`}>
      In Demonify öffnen
    </a>
  );
}

export function Hero({ img, round, label, title, children, actions }: { img: ReactNode; round?: boolean; label: string; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className={`p-hero ${round ? 'round' : ''}`}>
      <div className="p-hero-img">{img}</div>
      <div className="p-hero-text">
        <div className="p-label">{label}</div>
        <h1>{title}</h1>
        <div className="p-muted">{children}</div>
        {actions && <div className="p-actions">{actions}</div>}
      </div>
    </header>
  );
}

export function PlayButton({ onClick, playing, label = 'Abspielen' }: { onClick: () => void; playing?: boolean; label?: string }) {
  return (
    <button className="p-play" onClick={onClick} aria-label={playing ? 'Pause' : label} title={playing ? 'Pause' : label}>
      {playing ? '❚❚' : '▶'}
    </button>
  );
}

export function Heart({ trackId }: { trackId: string }) {
  const { favorites, toggleFavorite } = useWeb();
  const on = favorites.has(trackId);
  return (
    <button className={`p-icon heart ${on ? 'on' : ''}`} aria-pressed={on} aria-label={on ? 'Aus Lieblingssongs entfernen' : 'Zu Lieblingssongs hinzufügen'} onClick={() => void toggleFavorite(trackId)}>
      {on ? '♥' : '♡'}
    </button>
  );
}

export function TrackList({
  tracks,
  contextType,
  contextId,
  showCover = true,
  showAlbum = true,
  numbered,
  extraMenu,
}: {
  tracks: Track[];
  contextType?: string;
  contextId?: string;
  showCover?: boolean;
  showAlbum?: boolean;
  numbered?: boolean;
  extraMenu?: (t: Track, i: number) => ReactNode;
}) {
  const { player } = useWeb();
  const st = usePlayerState();
  const current = st.queue[st.index];
  return (
    <div className="p-tracks" role="list">
      {tracks.map((t, i) => {
        const active = current?.id === t.id;
        return (
          <div key={`${t.id}-${i}`} role="listitem" className={`p-track ${active ? 'active' : ''} ${t.available ? '' : 'unavailable'}`}>
            <button
              className="p-track-main"
              disabled={!t.available}
              onClick={() => (active ? player.toggle() : player.playTracks(tracks, i, { contextType, contextId }))}
              aria-label={`${t.title} abspielen`}
            >
              <span className="p-track-num">{active && st.playing ? '♫' : numbered ? t.trackNumber : i + 1}</span>
              {showCover && <Img id={t.coverImageId ?? t.release.coverImageId} size="thumb" />}
              <span className="p-track-text">
                <span className="p-track-title">{t.title}</span>
                <span className="p-track-sub">{artistLine(t)}</span>
              </span>
            </button>
            {showAlbum && (
              <Link className="p-track-album p-hide-sm" to={`/album/${t.release.id}`}>
                {t.release.title}
              </Link>
            )}
            <Heart trackId={t.id} />
            <span className="p-track-dur p-hide-sm">{formatDuration(t.durationMs)}</span>
            <TrackMenu track={t} extra={extraMenu?.(t, i)} />
          </div>
        );
      })}
    </div>
  );
}

export function TrackMenu({ track, extra }: { track: Track; extra?: ReactNode }) {
  const { player, toast } = useWeb();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const item = (label: string, fn: () => void) => (
    <button
      role="menuitem"
      onClick={() => {
        setOpen(false);
        fn();
      }}
    >
      {label}
    </button>
  );
  const share = async () => {
    const url = shareUrl('track', track.id);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: track.title, url });
      else {
        await navigator.clipboard.writeText(url);
        toast('Link kopiert');
      }
    } catch {
      /* abgebrochen */
    }
  };
  return (
    <div className="p-menu" ref={ref}>
      <button className="p-icon" aria-label={`Mehr zu ${track.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {open && (
        <div className="p-menu-list" role="menu">
          {item('Als Nächstes spielen', () => {
            void player.playNext([track]);
            toast('Spielt als Nächstes');
          })}
          {item('Zur Warteschlange hinzufügen', () => {
            void player.addToQueue([track]);
            toast('Zur Warteschlange hinzugefügt');
          })}
          {item('Zu Playlist hinzufügen …', () => setAdding(true))}
          {item('Zum Song', () => nav(`/track/${track.id}`))}
          {item('Zum Album', () => nav(`/album/${track.release.id}`))}
          {item('Zum Künstler', () => nav(`/artist/${(track.artists.find((a) => a.role === 'PRIMARY') ?? track.release.albumArtist).id}`))}
          {item('Link teilen', () => void share())}
          {extra}
        </div>
      )}
      {adding && <AddToPlaylist trackIds={[track.id]} onClose={() => setAdding(false)} />}
    </div>
  );
}

export function AddToPlaylist({ trackIds, onClose }: { trackIds: string[]; onClose: () => void }) {
  const { playlists, toast, bumpLibrary } = useWeb();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = async (p: PlaylistSummary) => {
    try {
      await api(`/playlists/${p.id}/tracks`, { method: 'POST', body: { trackIds } });
      toast(`Zu „${p.name}“ hinzugefügt`);
      bumpLibrary();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const create = async () => {
    try {
      const r = await api<{ playlist: PlaylistSummary }>('/playlists', { method: 'POST', body: { name: name.trim(), trackIds } });
      toast(`Playlist „${r.playlist.name}“ erstellt`);
      bumpLibrary();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Modal title="Zu Playlist hinzufügen" onClose={onClose}>
      <div className="stack">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void create();
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Neue Playlist" maxLength={100} style={{ flex: 1 }} />
          <button className="btn primary" disabled={!name.trim()}>
            Erstellen
          </button>
        </form>
        {playlists.map((p) => (
          <button key={p.id} className="p-list-btn" onClick={() => void add(p)}>
            <Img id={p.coverImageIds?.[0]} size="thumb" icon="≡" />
            <span>
              <strong>{p.name}</strong>
              <span className="p-muted"> · {p.trackCount} Songs</span>
            </span>
          </button>
        ))}
        {error && <div className="alert error">{error}</div>}
      </div>
    </Modal>
  );
}

export function Cards({ children }: { children: ReactNode }) {
  return <div className="p-cards">{children}</div>;
}

export function ReleaseCard({ r, showArtist = true }: { r: Release; showArtist?: boolean }) {
  return (
    <Link className="p-card" to={`/album/${r.id}`}>
      <Img id={r.coverImageId} size="medium" alt="" />
      <strong className="ellipsis">{r.title}</strong>
      <span className="p-muted ellipsis">{[r.year, RELEASE_TYPE_LABEL[r.type], showArtist ? r.albumArtist.name : null].filter(Boolean).join(' • ')}</span>
    </Link>
  );
}

export function ArtistCard({ a, label = 'Künstler' }: { a: Artist; label?: string }) {
  return (
    <Link className="p-card" to={`/artist/${a.id}`}>
      <Img id={a.imageId} size="medium" round icon="☺" />
      <strong className="ellipsis">{a.name}</strong>
      <span className="p-muted">{label}</span>
    </Link>
  );
}

export function PlaylistCard({ p }: { p: PlaylistSummary }) {
  return (
    <Link className="p-card" to={`/playlist/${p.id}`}>
      <Img id={p.coverImageIds?.[0]} size="medium" icon="≡" />
      <strong className="ellipsis">{p.name}</strong>
      <span className="p-muted">Playlist · {p.trackCount} Songs</span>
    </Link>
  );
}

export function Section({ title, children, more }: { title: string; children: ReactNode; more?: ReactNode }) {
  return (
    <section className="p-section">
      <div className="p-section-head">
        <h2>{title}</h2>
        {more}
      </div>
      {children}
    </section>
  );
}
