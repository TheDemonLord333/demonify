import { useState } from 'react';
import { Link, Route, Routes } from 'react-router';
import { api, errorMessage, RELEASE_TYPE_LABEL } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { UploadPage } from '../../pages/Upload';
import { useWeb } from '../context';
import type { Artist, Release } from '../types';
import { ErrorState, Hero, Img, Loading, Section, ShareButton } from '../ui';

interface Studio {
  artist: Artist | null;
  releases: Release[];
  trackCount: number;
}

/** Künstlerbereich: eigener Account-Künstler, eigene Diskografie, Upload (fest an den eigenen Künstler gebunden) */
export function StudioPage() {
  const studio = useApi<Studio>('/studio');
  if (studio.error) return <ErrorState error={studio.error} onRetry={studio.reload} />;
  if (!studio.data) return <Loading />;
  const artist = studio.data.artist;
  return (
    <Routes>
      <Route
        path="upload"
        element={
          artist ? (
            <div className="p-page">
              <Link to="/studio">← Zurück zum Künstlerbereich</Link>
              <UploadPage studio={{ artist, releaseLink: (id) => `/album/${id}` }} />
            </div>
          ) : (
            <CreateArtist onCreated={studio.reload} />
          )
        }
      />
      <Route path="*" element={artist ? <OwnArtist data={studio.data} reload={studio.reload} /> : <CreateArtist onCreated={studio.reload} />} />
    </Routes>
  );
}

function CreateArtist({ onCreated }: { onCreated: () => void }) {
  const { bumpLibrary } = useWeb();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="p-page">
      <h1>Künstler</h1>
      <div className="card stack" style={{ maxWidth: 520 }}>
        <h2 style={{ marginTop: 0 }}>Künstler erstellen</h2>
        <p className="p-muted">
          Lege deinen eigenen Künstler an, um Songs, Singles, EPs und Alben zu veröffentlichen. Jedes Konto kann genau einen eigenen Künstler haben.
        </p>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError(null);
            try {
              await api('/studio/artist', { method: 'POST', body: { name } });
              bumpLibrary();
              onCreated();
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="field">
            Künstlername
            <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} autoFocus />
          </label>
          {error && <div className="alert error">{error}</div>}
          <button className="btn primary" disabled={busy || !name.trim()}>
            Künstler erstellen
          </button>
        </form>
      </div>
    </div>
  );
}

function OwnArtist({ data, reload }: { data: Studio; reload: () => void }) {
  const { bumpLibrary, toast } = useWeb();
  const artist = data.artist!;
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      bumpLibrary();
      reload();
    } catch (e) {
      toast(errorMessage(e));
    }
  };
  const removeArtist = () =>
    run(async () => {
      const p = await api<{ ownReleases: number; ownTracks: number; otherReleases: number }>('/studio/artist/delete-preview');
      const msg = [
        `Künstler „${artist.name}“ löschen?`,
        '',
        p.ownReleases ? `${p.ownReleases} Veröffentlichung(en) mit ${p.ownTracks} Song(s) werden entfernt (die Dateien landen im Papierkorb des Servers).` : 'Es gibt noch keine Veröffentlichungen.',
        p.otherReleases ? `Bei ${p.otherReleases} Veröffentlichung(en) anderer Künstler wird nur deine Mitwirkung entfernt.` : '',
        '',
        'Danach kannst du einen neuen Künstler anlegen.',
      ].join('\n');
      if (!confirm(msg)) return;
      await api('/studio/artist', { method: 'DELETE' });
      toast('Künstler gelöscht');
    });
  const rename = () =>
    run(async () => {
      const name = prompt('Neuer Künstlername:', artist.name);
      if (!name?.trim() || name.trim() === artist.name) return;
      await api('/studio/artist', { method: 'PATCH', body: { name: name.trim() } });
    });
  const removeRelease = (r: Release) =>
    run(async () => {
      if (!confirm(`„${r.title}“ löschen? Die Songs werden aus Demonify entfernt.`)) return;
      await api(`/studio/releases/${r.id}`, { method: 'DELETE' });
      toast('Veröffentlichung gelöscht');
    });
  return (
    <div className="p-page">
      <Hero
        round
        img={<Img id={artist.imageId} size="large" round icon="☺" />}
        label="Dein Künstler"
        title={artist.name}
        actions={
          <>
            <Link className="btn primary" to="/studio/upload">
              ⇪ Hochladen
            </Link>
            <Link className="btn" to={`/artist/${artist.id}`}>
              Öffentliche Seite
            </Link>
            <ShareButton kind="artist" id={artist.id} title={artist.name} />
            <button className="btn" onClick={() => void rename()}>
              Umbenennen
            </button>
            <button className="btn danger" onClick={() => void removeArtist()}>
              Künstler löschen
            </button>
          </>
        }
      >
        {data.releases.length} Veröffentlichungen · {data.trackCount} Songs
      </Hero>
      {(['SINGLE', 'ALBUM', 'EP'] as const).map((type) => {
        const list = data.releases.filter((r) => r.type === type);
        return (
          <Section key={type} title={{ ALBUM: 'Alben', EP: 'EPs', SINGLE: 'Singles & Songs' }[type]}>
            {list.length === 0 ? (
              <p className="p-muted">Noch keine {RELEASE_TYPE_LABEL[type]}.</p>
            ) : (
              <div className="p-rows">
                {list.map((r) => (
                  <div key={r.id} className="p-row">
                    <Link to={`/album/${r.id}`} className="p-row-link">
                      <Img id={r.coverImageId} size="thumb" />
                      <span>
                        <strong>{r.title}</strong>
                        <span className="p-muted">
                          {[r.year, `${r.trackCount} Songs`].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    </Link>
                    <button className="btn small danger" onClick={() => void removeRelease(r)}>
                      Löschen
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Section>
        );
      })}
    </div>
  );
}
