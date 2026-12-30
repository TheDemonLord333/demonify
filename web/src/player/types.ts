import type { Artist, Release } from '../lib/api';

export type { Artist, Release };

export interface Track {
  id: string;
  title: string;
  discNumber: number;
  trackNumber: number;
  durationMs: number;
  available: boolean;
  genre: string | null;
  year: number | null;
  coverImageId: string | null;
  hasOwnCover: boolean;
  artists: Array<{ id: string; name: string; role: 'PRIMARY' | 'FEATURED' }>;
  release: { id: string; title: string; type: Release['type']; year: number | null; coverImageId: string | null; albumArtist: { id: string; name: string } };
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description?: string | null;
  trackCount: number;
  coverImageIds?: string[];
  visibility?: 'PRIVATE' | 'PUBLIC';
  updatedAt: string;
}

export interface PlaylistDetail {
  playlist: PlaylistSummary & {
    durationMs: number;
    visibility: 'PRIVATE' | 'PUBLIC';
    isOwner: boolean;
    owner: { id: string; name: string };
  };
  entries: Array<{ entryId: string; position: number; addedAt: string; track: Track }>;
}

export interface ArtistDetail {
  artist: Artist;
  following: boolean;
  trackCount: number;
  releases: Release[];
  appearsOn: Release[];
  topTracks: Track[];
}

export interface ReleaseDetail {
  release: Release & { durationMs: number };
  saved: boolean;
  tracks: Track[];
}

export interface HomeData {
  recentlyPlayed: Track[];
  newReleases: Release[];
  playlists: PlaylistSummary[];
  favoritesCount: number;
  followedArtists: Artist[];
}

export interface SearchResult {
  query: string;
  tracks: { items: Track[]; total: number };
  artists: { items: Artist[]; total: number };
  releases: { items: Release[]; total: number };
  playlists: { items: PlaylistSummary[]; total: number };
}

export const artistLine = (t: Track) => {
  const primary = t.artists.filter((a) => a.role === 'PRIMARY').map((a) => a.name);
  const feat = t.artists.filter((a) => a.role === 'FEATURED').map((a) => a.name);
  const main = primary.length ? primary.join(', ') : t.release.albumArtist.name;
  return feat.length ? `${main} feat. ${feat.join(', ')}` : main;
};
