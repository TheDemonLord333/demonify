import { api, imageUrl } from '../lib/api';
import { artistLine, type Track } from './types';

export type RepeatMode = 'off' | 'all' | 'one';

export interface PlayerState {
  queue: Track[];
  index: number;
  playing: boolean;
  loading: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  volume: number;
  error: string | null;
  autoplaySearching: boolean;
}

const initial: PlayerState = {
  queue: [],
  index: -1,
  playing: false,
  loading: false,
  position: 0,
  duration: 0,
  shuffle: false,
  repeat: 'off',
  volume: 1,
  error: null,
  autoplaySearching: false,
};

type Quality = 'original' | 'high' | 'normal' | 'low';

/**
 * Wiedergabe im Browser (HTML5-Audio): Warteschlange, Shuffle, Wiederholung, Autoplay ähnlicher Titel,
 * Hörverlauf und Media-Session (Sperrbildschirm/Medientasten). Streams kommen über kurzlebige,
 * signierte URLs des gemeinsamen Backends (Range/Seeking wie in der App).
 * Verhalten wie in der App: Autoplay nur bei regulärem Ende ohne Wiederholung; Pause, Stopp und Fehler lösen
 * nichts aus; eine Nutzeraktion während der Titelsuche hat Vorrang.
 */
export class WebPlayer {
  readonly audio: HTMLAudioElement;
  private state: PlayerState = initial;
  private listeners = new Set<() => void>();
  private original: Track[] | null = null;
  private loadToken = 0;
  private revision = 0;
  private prepared = false;
  private historySent = false;
  private resumeAt = 0;
  private userId: string | null = null;
  private context: { type?: string; id?: string } = {};
  private quality: Quality = 'original';
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(audio?: HTMLAudioElement) {
    this.audio = audio ?? new Audio();
    this.audio.preload = 'auto';
    this.audio.addEventListener('playing', () => this.set({ playing: true, loading: false }));
    this.audio.addEventListener('pause', () => this.set({ playing: false }));
    this.audio.addEventListener('waiting', () => this.set({ loading: true }));
    this.audio.addEventListener('canplay', () => this.set({ loading: false }));
    this.audio.addEventListener('durationchange', () => this.set({ duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0 }));
    this.audio.addEventListener('timeupdate', () => this.onTime());
    this.audio.addEventListener('ended', () => void this.onEnded());
    this.audio.addEventListener('error', () => {
      if (!this.prepared) return;
      this.prepared = false;
      this.set({ playing: false, loading: false, error: 'Wiedergabefehler: Die Audiodatei konnte nicht geladen werden.' });
    });
    this.setupMediaSession();
  }

  // ───────── Zustand
  getState = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }
  private setQueue(queue: Track[], index: number) {
    this.revision++;
    this.set({ queue, index });
    this.schedulePersist();
    this.updateMediaSession();
  }
  get current(): Track | null {
    return this.state.queue[this.state.index] ?? null;
  }

  setQuality(q: Quality) {
    this.quality = q;
  }

  // ───────── Steuerung
  async playTracks(tracks: Track[], index = 0, opts: { shuffle?: boolean; contextType?: string; contextId?: string } = {}) {
    const playable = tracks.filter((t) => t.available);
    if (!playable.length) return;
    const start = Math.max(0, playable.indexOf(tracks[index] ?? playable[0]!));
    this.context = { type: opts.contextType, id: opts.contextId };
    if (opts.shuffle) {
      this.original = playable;
      const first = playable[start]!;
      const rest = shuffled(playable.filter((_, i) => i !== start));
      this.set({ shuffle: true });
      this.setQueue([first, ...rest], 0);
    } else {
      this.original = null;
      this.set({ shuffle: false });
      this.setQueue(playable, start);
    }
    await this.load(true);
  }

  async play() {
    if (!this.current) return;
    if (!this.prepared) return this.load(true, this.resumeAt);
    await this.audio.play().catch((e) => this.set({ error: errorText(e) }));
  }
  pause() {
    this.audio.pause();
  }
  toggle() {
    return this.state.playing ? this.pause() : this.play();
  }
  stop() {
    this.loadToken++;
    this.audio.pause();
    this.prepared = false;
    this.set({ playing: false });
  }
  seek(sec: number) {
    if (!this.prepared) {
      this.resumeAt = sec;
      this.set({ position: sec });
      return;
    }
    this.audio.currentTime = sec;
  }
  setVolume(v: number) {
    this.audio.volume = Math.min(1, Math.max(0, v));
    this.set({ volume: this.audio.volume });
    try {
      localStorage.setItem('dmf.volume', String(this.audio.volume));
    } catch {
      /* ohne Speicher */
    }
  }

  private nextIndex(auto: boolean): number | null {
    const { queue, index, repeat } = this.state;
    if (!queue.length) return null;
    if (auto && repeat === 'one') return index;
    if (index + 1 < queue.length) return index + 1;
    if (repeat === 'all' || (!auto && repeat === 'one')) return 0;
    return null;
  }

  async next() {
    const i = this.nextIndex(false);
    if (i === null) return;
    this.setQueue(this.state.queue, i);
    await this.load(true);
  }
  /** Wie in der App: nach 3 Sekunden springt „Zurück“ an den Titelanfang */
  async previous() {
    const { index, queue, repeat } = this.state;
    if (this.state.position > 3 || (index === 0 && repeat === 'off') || !queue.length) {
      this.seek(0);
      return;
    }
    this.setQueue(queue, index > 0 ? index - 1 : queue.length - 1);
    await this.load(true);
  }
  async jumpTo(i: number) {
    if (i < 0 || i >= this.state.queue.length) return;
    this.setQueue(this.state.queue, i);
    await this.load(true);
  }
  setShuffle(on: boolean) {
    const { queue, index } = this.state;
    const cur = queue[index];
    if (on && !this.state.shuffle) {
      this.original = queue;
      const rest = shuffled(queue.filter((_, i) => i !== index));
      this.set({ shuffle: true });
      this.setQueue(cur ? [cur, ...rest] : rest, cur ? 0 : -1);
    } else if (!on && this.state.shuffle) {
      const orig = this.original ?? queue;
      this.original = null;
      this.set({ shuffle: false });
      this.setQueue(orig, cur ? Math.max(0, orig.indexOf(cur)) : -1);
    }
  }
  cycleRepeat() {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    this.set({ repeat: order[(order.indexOf(this.state.repeat) + 1) % 3]! });
    this.schedulePersist();
  }
  async playNext(tracks: Track[]) {
    const add = tracks.filter((t) => t.available);
    if (!add.length) return;
    const { queue, index } = this.state;
    const wasEmpty = !queue.length;
    const q = [...queue.slice(0, index + 1), ...add, ...queue.slice(index + 1)];
    if (this.original) this.original = [...this.original, ...add];
    this.setQueue(q, wasEmpty ? 0 : index);
    if (wasEmpty) await this.load(true);
  }
  async addToQueue(tracks: Track[]) {
    const add = tracks.filter((t) => t.available);
    if (!add.length) return;
    const wasEmpty = !this.state.queue.length;
    if (this.original) this.original = [...this.original, ...add];
    this.setQueue([...this.state.queue, ...add], wasEmpty ? 0 : this.state.index);
    if (wasEmpty) await this.load(true);
  }
  async removeAt(i: number) {
    const { queue, index } = this.state;
    if (i < 0 || i >= queue.length) return;
    const removed = queue[i]!;
    const q = queue.filter((_, j) => j !== i);
    if (this.original) this.original = this.original.filter((t) => t !== removed);
    if (!q.length) {
      this.stop();
      this.setQueue([], -1);
      return;
    }
    if (i === index) {
      this.setQueue(q, Math.min(index, q.length - 1));
      await this.load(this.state.playing);
    } else this.setQueue(q, i < index ? index - 1 : index);
  }
  clear() {
    this.stop();
    this.original = null;
    this.audio.removeAttribute('src');
    this.setQueue([], -1);
    this.set({ position: 0, duration: 0, error: null });
  }

  // ───────── Laden
  private async load(autoplay: boolean, start = 0) {
    const t = this.current;
    if (!t) return;
    const token = ++this.loadToken;
    this.prepared = false;
    this.historySent = false;
    this.set({ loading: true, error: null, position: start, duration: t.durationMs / 1000 });
    try {
      const r = await api<{ url: string }>(`/tracks/${t.id}/stream-url`, { method: 'POST', body: { quality: this.quality } });
      if (token !== this.loadToken) return;
      this.audio.src = r.url;
      if (start > 0) this.audio.currentTime = start;
      this.prepared = true;
      this.resumeAt = 0;
      if (autoplay) await this.audio.play();
      this.set({ loading: false });
    } catch (e) {
      if (token !== this.loadToken) return;
      // Autoplay-Sperre des Browsers: Titel ist geladen, Nutzer muss einmal auf Play tippen
      if ((e as Error).name === 'NotAllowedError') {
        this.set({ loading: false, playing: false });
        return;
      }
      this.prepared = false;
      this.set({ loading: false, playing: false, error: errorText(e) });
    }
  }

  private onTime() {
    if (!this.prepared) return;
    const p = this.audio.currentTime;
    this.set({ position: p });
    const d = this.state.duration;
    if (!this.historySent && d > 0 && (p >= 30 || p >= d * 0.5)) {
      this.historySent = true;
      const t = this.current;
      if (t) {
        void api('/library/history', {
          method: 'POST',
          body: { trackId: t.id, contextType: this.context.type, contextId: this.context.id },
        }).catch(() => undefined);
      }
    }
    this.schedulePersist();
  }

  private async onEnded() {
    if (!this.prepared || this.state.error) return;
    if (this.state.repeat === 'one') {
      this.audio.currentTime = 0;
      this.historySent = false;
      await this.audio.play().catch(() => undefined);
      return;
    }
    const i = this.nextIndex(true);
    if (i !== null) {
      this.setQueue(this.state.queue, i);
      await this.load(true);
      return;
    }
    const finished = this.current;
    this.prepared = false;
    this.resumeAt = 0;
    this.set({ playing: false, position: 0 });
    if (finished) await this.autoplayAfter(finished);
  }

  /** Ähnlichen, zufälligen Titel anhängen und spielen – verworfen, wenn der Nutzer inzwischen etwas anderes startet */
  private async autoplayAfter(finished: Track) {
    const revision = this.revision;
    const token = this.loadToken;
    this.set({ autoplaySearching: true });
    let candidates: Track[] = [];
    try {
      const recent = this.state.queue.slice(-100).map((t) => t.id).filter((id) => id !== finished.id);
      const q = (extra: string) => api<{ items: Track[] }>(`/tracks/${finished.id}/similar?limit=20${extra}`);
      candidates = (await q(recent.length ? `&exclude=${recent.join(',')}` : '')).items;
      if (!candidates.length && recent.length) candidates = (await q('')).items;
    } catch {
      candidates = [];
    } finally {
      this.set({ autoplaySearching: false });
    }
    if (revision !== this.revision || token !== this.loadToken || this.state.playing) return;
    const next = candidates.find((t) => t.available && t.id !== finished.id);
    if (!next) return;
    this.context = { type: 'autoplay', id: finished.id };
    if (this.original) this.original = [...this.original, next];
    this.setQueue([...this.state.queue, next], this.state.queue.length);
    await this.load(true);
  }

  // ───────── Benutzerwechsel & Wiederherstellung (pro Benutzer im Browser)
  onUser(userId: string | null) {
    if (userId === this.userId) return;
    this.persistNow();
    this.userId = userId;
    this.clear();
    try {
      const v = Number(localStorage.getItem('dmf.volume') ?? '1');
      if (Number.isFinite(v)) this.setVolume(v);
    } catch {
      /* ohne Speicher */
    }
    if (!userId) return;
    try {
      const raw = localStorage.getItem(`dmf.player.${userId}`);
      if (!raw) return;
      const j = JSON.parse(raw) as { queue: Track[]; index: number; position: number; shuffle: boolean; repeat: RepeatMode };
      if (!Array.isArray(j.queue) || !j.queue.length) return;
      this.resumeAt = j.position ?? 0;
      this.set({ shuffle: !!j.shuffle, repeat: j.repeat ?? 'off', position: this.resumeAt });
      this.setQueue(j.queue, Math.min(Math.max(0, j.index), j.queue.length - 1));
      this.set({ duration: (this.current?.durationMs ?? 0) / 1000 });
    } catch {
      /* beschädigter Speicher → leer starten */
    }
  }
  private schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => this.persistNow(), 3000);
  }
  persistNow() {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = null;
    if (!this.userId) return;
    try {
      const key = `dmf.player.${this.userId}`;
      if (!this.state.queue.length) localStorage.removeItem(key);
      else
        localStorage.setItem(
          key,
          JSON.stringify({ queue: this.state.queue.slice(0, 500), index: this.state.index, position: this.state.position, shuffle: this.state.shuffle, repeat: this.state.repeat }),
        );
    } catch {
      /* Speicher voll/gesperrt */
    }
  }

  // ───────── Media Session (Sperrbildschirm, Medientasten, Bluetooth)
  private setupMediaSession() {
    const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!ms) return;
    const h = (a: MediaSessionAction, fn: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(a, fn);
      } catch {
        /* nicht unterstützt */
      }
    };
    h('play', () => void this.play());
    h('pause', () => this.pause());
    h('nexttrack', () => void this.next());
    h('previoustrack', () => void this.previous());
    h('seekto', (d) => d.seekTime !== undefined && this.seek(d.seekTime));
  }
  private updateMediaSession() {
    const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    const t = this.current;
    if (!ms || typeof MediaMetadata === 'undefined') return;
    if (!t) {
      ms.metadata = null;
      return;
    }
    const art = imageUrl(t.coverImageId ?? t.release.coverImageId, 'large');
    ms.metadata = new MediaMetadata({
      title: t.title,
      artist: artistLine(t),
      album: t.release.title,
      artwork: art ? [{ src: new URL(art, location.origin).toString(), sizes: '640x640', type: 'image/jpeg' }] : [],
    });
  }
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
