import { Navigate, Route, Routes, useParams } from 'react-router';
import { useAuth } from '../lib/auth';
import { EmailBanner, SetupPage } from '../pages/Account';
import { Login, Shell } from './Shell';
import { HomePage } from './pages/Home';
import { SearchPage } from './pages/Search';
import { LibraryPage } from './pages/Library';
import { AlbumPage, ArtistPage, FavoritesPage, PlaylistPage, TrackPage } from './pages/Detail';
import { StudioPage } from './pages/Studio';
import { SettingsPage } from './pages/Settings';
import { QueuePage } from './pages/Queue';
import { NotFound } from './ui';

function ReleaseRedirect() {
  const { id = '' } = useParams();
  return <Navigate to={`/album/${id}`} replace />;
}

/**
 * Musik-Webversion. Ohne Anmeldung erscheint das Login an Ort und Stelle – die URL (z. B. ein geteilter
 * /track/{id}-Link) bleibt erhalten und zeigt nach der Anmeldung direkt den Inhalt.
 */
export function PlayerApp() {
  const { user, loading } = useAuth();
  if (loading) return <div className="login-wrap muted">Lade …</div>;
  if (!user) return <Login />;
  if (user.mustChangePassword) return <SetupPage />;
  return (
    <Shell>
      <EmailBanner />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/library" element={<LibraryPage />} />
        <Route path="/favorites" element={<FavoritesPage />} />
        <Route path="/artist/:id" element={<ArtistPage />} />
        <Route path="/album/:id" element={<AlbumPage />} />
        <Route path="/release/:id" element={<ReleaseRedirect />} />
        <Route path="/track/:id" element={<TrackPage />} />
        <Route path="/playlist/:id" element={<PlaylistPage />} />
        <Route path="/studio/*" element={<StudioPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/queue" element={<QueuePage />} />
        <Route path="*" element={<NotFound what="Seite" />} />
      </Routes>
    </Shell>
  );
}
