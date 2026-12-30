import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { WebPlayer, type PlayerState } from './engine';
import type { PlaylistSummary } from './types';

interface Ctx {
  player: WebPlayer;
  favorites: Set<string>;
  toggleFavorite: (trackId: string) => Promise<void>;
  playlists: PlaylistSummary[];
  reloadPlaylists: () => void;
  toast: (msg: string) => void;
  /** erhöht sich bei Änderungen an Bibliothek/Playlists → Seiten laden neu */
  libraryVersion: number;
  bumpLibrary: () => void;
}

const PlayerCtx = createContext<Ctx | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [player] = useState(() => new WebPlayer());
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [toastMsg, setToast] = useState<string | null>(null);
  const [libraryVersion, setLibraryVersion] = useState(0);

  useEffect(() => {
    player.onUser(user && !user.mustChangePassword ? user.id : null);
    if (!user || user.mustChangePassword) return;
    api<{ ids: string[] }>('/library/favorites/ids')
      .then((r) => setFavorites(new Set(r.ids)))
      .catch(() => undefined);
    api<{ settings: { streamingQuality?: 'original' | 'high' | 'normal' | 'low' } }>('/me/settings')
      .then((r) => player.setQuality(r.settings.streamingQuality ?? 'original'))
      .catch(() => undefined);
  }, [user, player]);

  useEffect(() => {
    const save = () => player.persistNow();
    window.addEventListener('pagehide', save);
    return () => window.removeEventListener('pagehide', save);
  }, [player]);

  const reloadPlaylists = useCallback(() => {
    api<{ items: PlaylistSummary[] }>('/playlists')
      .then((r) => setPlaylists(r.items))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (user && !user.mustChangePassword) reloadPlaylists();
  }, [user, reloadPlaylists, libraryVersion]);

  const toggleFavorite = useCallback(async (trackId: string) => {
    let on = false;
    setFavorites((f) => {
      const n = new Set(f);
      on = !n.has(trackId);
      if (on) n.add(trackId);
      else n.delete(trackId);
      return n;
    });
    try {
      await api(`/library/favorites/${trackId}`, { method: on ? 'PUT' : 'DELETE' });
      setLibraryVersion((v) => v + 1);
    } catch {
      // zurücksetzen
      setFavorites((f) => {
        const n = new Set(f);
        if (on) n.delete(trackId);
        else n.add(trackId);
        return n;
      });
    }
  }, []);

  const toast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((m) => (m === msg ? null : m)), 3500);
  }, []);

  const value = useMemo(
    () => ({ player, favorites, toggleFavorite, playlists, reloadPlaylists, toast, libraryVersion, bumpLibrary: () => setLibraryVersion((v) => v + 1) }),
    [player, favorites, toggleFavorite, playlists, reloadPlaylists, toast, libraryVersion],
  );
  return (
    <PlayerCtx.Provider value={value}>
      {children}
      {toastMsg && (
        <div className="p-toast" role="status">
          {toastMsg}
        </div>
      )}
    </PlayerCtx.Provider>
  );
}

export function useWeb(): Ctx {
  const c = useContext(PlayerCtx);
  if (!c) throw new Error('PlayerProvider fehlt');
  return c;
}

export function usePlayerState(): PlayerState {
  const { player } = useWeb();
  return useSyncExternalStore(player.subscribe, player.getState);
}
