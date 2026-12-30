import { useWeb, usePlayerState } from '../context';
import { artistLine } from '../types';
import { Img } from '../ui';

export function QueuePage() {
  const { player } = useWeb();
  const st = usePlayerState();
  return (
    <div className="p-page">
      <div className="p-section-head">
        <h1>Warteschlange</h1>
        {st.queue.length > 0 && (
          <button className="btn small" onClick={() => player.clear()}>
            Leeren
          </button>
        )}
      </div>
      {st.queue.length === 0 && <p className="p-muted">Die Warteschlange ist leer.</p>}
      <div className="p-rows">
        {st.queue.map((t, i) => (
          <div key={`${t.id}-${i}`} className={`p-row ${i === st.index ? 'active' : ''}`}>
            <button className="p-row-link" onClick={() => void player.jumpTo(i)} aria-label={`${t.title} abspielen`}>
              <Img id={t.coverImageId ?? t.release.coverImageId} size="thumb" />
              <span>
                <strong>{t.title}</strong>
                <span className="p-muted">{artistLine(t)}</span>
              </span>
            </button>
            {i === st.index ? (
              <span className="badge success">Läuft</span>
            ) : (
              <button className="p-icon" aria-label={`${t.title} entfernen`} onClick={() => void player.removeAt(i)}>
                ✕
              </button>
            )}
          </div>
        ))}
      </div>
      {st.autoplaySearching && <p className="p-muted">Suche ähnliche Titel …</p>}
    </div>
  );
}
