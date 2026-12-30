import { useState, type FormEvent } from 'react';
import { api, errorMessage, type User } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useApi } from '../../lib/hooks';
import { useWeb } from '../context';

type Quality = 'original' | 'high' | 'normal' | 'low';

export function SettingsPage() {
  const { user, setup, setUser, logout } = useAuth();
  const { player, toast } = useWeb();
  const settings = useApi<{ settings: { streamingQuality: Quality } }>('/me/settings');
  const [desktopLinks, setDesktopLinks] = useState(() => {
    try {
      return localStorage.getItem('dmf.desktopLinks') === '1';
    } catch {
      return false;
    }
  });
  if (!user) return null;

  const saveName = async () => {
    const name = prompt('Anzeigename (leer = Anmeldename anzeigen):', user.displayName ?? '');
    if (name === null) return;
    try {
      const r = await api<{ user: User }>('/me', { method: 'PATCH', body: { displayName: name.trim() || null } });
      setUser(r.user);
      toast('Anzeigename gespeichert');
    } catch (e) {
      toast(errorMessage(e));
    }
  };

  return (
    <div className="p-page" style={{ maxWidth: 720 }}>
      <h1>Einstellungen</h1>
      <section className="card stack">
        <h2 style={{ marginTop: 0 }}>Konto</h2>
        <div className="p-kv">
          <span>Anmeldename</span>
          <strong>{user.username}</strong>
        </div>
        <div className="p-kv">
          <span>Anzeigename</span>
          <span>
            {user.displayName ?? <em className="p-muted">nicht festgelegt</em>}{' '}
            <button className="btn small" onClick={() => void saveName()}>
              Ändern
            </button>
          </span>
        </div>
        <div className="p-kv">
          <span>E-Mail</span>
          <span>{user.email ?? <em className="p-muted">keine bestätigte Adresse</em>}</span>
        </div>
        {setup?.pendingEmail && <div className="p-small p-muted">Wartet auf Bestätigung: {setup.pendingEmail}</div>}
        <EmailChange />
        <PasswordChange />
        <div className="row">
          {user.role === 'ADMIN' && (
            <a className="btn" href="/admin/">
              Zur Verwaltung
            </a>
          )}
          <button className="btn danger" onClick={() => void logout()}>
            Abmelden
          </button>
        </div>
      </section>
      <section className="card stack">
        <h2 style={{ marginTop: 0 }}>Wiedergabe</h2>
        <label className="field">
          Streaming-Qualität
          <select
            value={settings.data?.settings.streamingQuality ?? 'original'}
            onChange={async (e) => {
              const q = e.target.value as Quality;
              await api('/me/settings', { method: 'PUT', body: { streamingQuality: q } });
              player.setQuality(q);
              settings.reload();
            }}
          >
            <option value="original">Original</option>
            <option value="high">Hoch (256 kbit/s AAC)</option>
            <option value="normal">Normal (160 kbit/s AAC)</option>
            <option value="low">Niedrig (96 kbit/s AAC)</option>
          </select>
        </label>
        <p className="p-small p-muted">
          Gilt für App und Web. Offline-Downloads und der Equalizer sind nur in der App verfügbar; im Browser wird gestreamt.
        </p>
      </section>
      <section className="card stack">
        <h2 style={{ marginTop: 0 }}>Links</h2>
        <label className="p-toggle">
          <input
            type="checkbox"
            checked={desktopLinks}
            onChange={(e) => {
              setDesktopLinks(e.target.checked);
              try {
                localStorage.setItem('dmf.desktopLinks', e.target.checked ? '1' : '0');
              } catch {
                /* */
              }
            }}
          />
          „In Demonify öffnen“ anzeigen (nur mit installierter Demonify-Desktop-App)
        </label>
        <p className="p-small p-muted">Auf Android und iOS öffnen geteilte Links die App automatisch, wenn sie installiert ist.</p>
      </section>
    </div>
  );
}

function EmailChange() {
  const { setup, setUser, user } = useAuth();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  if (!setup?.emailRequired && !user?.email) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ pendingEmail: string }>('/me/email', { method: 'POST', body: { email, password } });
      if (user && setup) setUser(user, { ...setup, pendingEmail: r.pendingEmail });
      setMsg(`Bestätigungslink an ${r.pendingEmail} gesendet.`);
      setOpen(false);
      setPassword('');
    } catch (err) {
      setMsg(errorMessage(err));
    }
  };
  return (
    <div>
      <button className="btn small" onClick={() => setOpen(!open)}>
        E-Mail-Adresse ändern
      </button>
      {msg && <div className="p-small">{msg}</div>}
      {open && (
        <form className="stack" onSubmit={submit} style={{ marginTop: 8 }}>
          <input type="email" required placeholder="Neue E-Mail-Adresse" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          <input type="password" required placeholder="Aktuelles Passwort" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          <button className="btn primary">Bestätigungslink senden</button>
        </form>
      )}
    </div>
  );
}

function PasswordChange() {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) return setMsg('Die Passwörter stimmen nicht überein.');
    try {
      await api('/me/password', { method: 'POST', body: { currentPassword: cur, newPassword: pw } });
      setMsg('Passwort geändert. Andere Geräte wurden abgemeldet.');
      setOpen(false);
      setCur('');
      setPw('');
      setPw2('');
    } catch (err) {
      setMsg(errorMessage(err));
    }
  };
  return (
    <div>
      <button className="btn small" onClick={() => setOpen(!open)}>
        Passwort ändern
      </button>
      {msg && <div className="p-small">{msg}</div>}
      {open && (
        <form className="stack" onSubmit={submit} style={{ marginTop: 8 }}>
          <input type="password" required placeholder="Aktuelles Passwort" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" />
          <input type="password" required minLength={10} placeholder="Neues Passwort (mind. 10 Zeichen)" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
          <input type="password" required minLength={10} placeholder="Neues Passwort wiederholen" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" />
          <button className="btn primary">Speichern</button>
        </form>
      )}
    </div>
  );
}
