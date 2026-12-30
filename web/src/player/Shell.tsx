import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDuration } from '../lib/format';
import { useWeb, usePlayerState } from './context';
import { artistLine } from './types';
import { Heart, Img } from './ui';

export function Login() {
  const { login } = useAuth();
  const [id, setId] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // Nach der Anmeldung bleibt die aufgerufene Adresse erhalten → direkt zum geteilten Inhalt
      await login(id, pw);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const deep = location.pathname !== '/';
  return (
    <div className="login-wrap">
      <form className="card login-card stack" onSubmit={submit}>
        <img className="logo" src="/icon-192.png" alt="Demonify" />
        <h1 style={{ textAlign: 'center', marginBottom: 4 }}>Demonify</h1>
        <p className="muted" style={{ textAlign: 'center' }}>
          {deep ? 'Melde dich an, um den geteilten Inhalt zu öffnen.' : 'Deine private Musikplattform'}
        </p>
        <label className="field">
          Anmeldename oder E-Mail
          <input value={id} onChange={(e) => setId(e.target.value)} autoComplete="username" autoFocus required maxLength={254} />
        </label>
        <label className="field">
          Passwort
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && <div className="alert error">{error}</div>}
        <button className="btn primary" disabled={busy || !id || !pw}>
          {busy ? 'Anmelden …' : 'Anmelden'}
        </button>
        <a href="/admin/passwort-vergessen" style={{ textAlign: 'center' }}>
          Passwort vergessen?
        </a>
        <p className="dim" style={{ textAlign: 'center' }}>
          Noch kein Konto? Demonify ist privat – du brauchst eine Einladung.
        </p>
      </form>
    </div>
  );
}

const NAV = [
  { to: '/', label: 'Start', icon: '⌂', end: true },
  { to: '/search', label: 'Suche', icon: '⌕' },
  { to: '/library', label: 'Mediathek', icon: '▤' },
  { to: '/studio', label: 'Künstler', icon: '★' },
];

export function Shell({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const st = usePlayerState();
  return (
    <div className={`p-shell ${st.queue.length ? 'has-player' : ''}`}>
      <nav className="p-side" aria-label="Hauptnavigation">
        <Link to="/" className="p-brand">
          <img src="/icon-192.png" alt="" />
          Demonify
        </Link>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `p-nav ${isActive ? 'active' : ''}`}>
            <span aria-hidden>{n.icon}</span> {n.label}
          </NavLink>
        ))}
        <NavLink to="/favorites" className={({ isActive }) => `p-nav ${isActive ? 'active' : ''}`}>
          <span aria-hidden>♥</span> Lieblingssongs
        </NavLink>
        <div className="p-spacer" />
        {user?.role === 'ADMIN' && (
          <a className="p-nav" href="/admin/">
            <span aria-hidden>⚙</span> Verwaltung
          </a>
        )}
        <NavLink to="/settings" className={({ isActive }) => `p-nav ${isActive ? 'active' : ''}`}>
          <span aria-hidden>☰</span> Einstellungen
        </NavLink>
      </nav>
      <main className="p-main">{children}</main>
      <PlayerBar />
      <nav className="p-tabs" aria-label="Navigation">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `p-tab ${isActive ? 'active' : ''}`}>
            <span aria-hidden>{n.icon}</span>
            {n.label}
          </NavLink>
        ))}
        {/* „Mehr“ = Einstellungen; Admins finden dort den Link zur Verwaltung */}
        <NavLink to="/settings" className={({ isActive }) => `p-tab ${isActive ? 'active' : ''}`}>
          <span aria-hidden>☰</span>Mehr
        </NavLink>
      </nav>
    </div>
  );
}

function PlayerBar() {
  const { player } = useWeb();
  const st = usePlayerState();
  const t = st.queue[st.index];
  if (!t) return null;
  const repeatLabel = { off: 'Wiederholen aus', all: 'Alle wiederholen', one: 'Song wiederholen' }[st.repeat];
  return (
    <div className="p-player" role="region" aria-label="Wiedergabe">
      <div className="p-now">
        <Img id={t.coverImageId ?? t.release.coverImageId} size="small" />
        <div className="p-now-text">
          <Link to={`/track/${t.id}`} className="ellipsis">
            <strong>{t.title}</strong>
          </Link>
          <Link to={`/album/${t.release.id}`} className="p-muted ellipsis">
            {artistLine(t)}
          </Link>
        </div>
        <Heart trackId={t.id} />
      </div>
      <div className="p-controls">
        <div className="p-buttons">
          <button className={`p-icon p-hide-xs ${st.shuffle ? 'on' : ''}`} aria-pressed={st.shuffle} aria-label="Zufallswiedergabe" onClick={() => player.setShuffle(!st.shuffle)}>
            ⤨
          </button>
          <button className="p-icon" aria-label="Zurück" onClick={() => void player.previous()}>
            ⏮
          </button>
          <button className="p-play small" aria-label={st.playing ? 'Pause' : 'Abspielen'} onClick={() => void player.toggle()}>
            {st.loading && !st.playing ? '…' : st.playing ? '❚❚' : '▶'}
          </button>
          <button className="p-icon" aria-label="Weiter" onClick={() => void player.next()}>
            ⏭
          </button>
          <button className={`p-icon p-hide-xs ${st.repeat !== 'off' ? 'on' : ''}`} aria-label={repeatLabel} title={repeatLabel} onClick={() => player.cycleRepeat()}>
            {st.repeat === 'one' ? '↻¹' : '↻'}
          </button>
        </div>
        <div className="p-progress">
          <span className="p-hide-sm">{formatDuration(st.position * 1000)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, st.duration)}
            step={0.5}
            value={Math.min(st.position, st.duration || 0)}
            onChange={(e) => player.seek(Number(e.target.value))}
            aria-label="Position"
          />
          <span className="p-hide-sm">{formatDuration(st.duration * 1000)}</span>
        </div>
        {st.error && <div className="p-error ellipsis">{st.error}</div>}
      </div>
      <div className="p-extra p-hide-sm">
        <Link to="/queue" className="p-icon" aria-label="Warteschlange" title="Warteschlange">
          ≡
        </Link>
        <input type="range" min={0} max={1} step={0.01} value={st.volume} onChange={(e) => player.setVolume(Number(e.target.value))} aria-label="Lautstärke" />
      </div>
    </div>
  );
}
