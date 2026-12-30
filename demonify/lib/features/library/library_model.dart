import '../catalog/models.dart';

/// Kategorien der Bibliothek. `null` = Gesamtansicht ohne Filter.
enum LibraryFilter { playlists, albums, artists }

/// Ein Eintrag der persönlichen Bibliothek: eigene Playlist, gespeicherte Veröffentlichung oder gefolgter Künstler.
/// Gesamtansicht und Filter verwenden dieselbe Liste – ein Filter blendet nur Kategorien aus.
sealed class LibraryEntry {
  const LibraryEntry();
  String get id;
  String get name;

  /// Hinzugefügt/gefolgt bzw. zuletzt geändert (Playlist) – für „Zuletzt“
  DateTime? get addedAt;
  LibraryFilter get category;
}

class PlaylistLibraryEntry extends LibraryEntry {
  const PlaylistLibraryEntry(this.playlist);
  final PlaylistSummary playlist;
  @override
  String get id => playlist.id;
  @override
  String get name => playlist.name;
  @override
  DateTime? get addedAt => playlist.updatedAt;
  @override
  LibraryFilter get category => LibraryFilter.playlists;
}

class ReleaseLibraryEntry extends LibraryEntry {
  const ReleaseLibraryEntry(this.release, this.savedAt);
  final Release release;
  final DateTime? savedAt;
  @override
  String get id => release.id;
  @override
  String get name => release.title;
  @override
  DateTime? get addedAt => savedAt;
  @override
  LibraryFilter get category => LibraryFilter.albums;
}

class ArtistLibraryEntry extends LibraryEntry {
  const ArtistLibraryEntry(this.artist, this.followedAt);
  final ArtistRef artist;
  final DateTime? followedAt;
  @override
  String get id => artist.id;
  @override
  String get name => artist.name;
  @override
  DateTime? get addedAt => followedAt;
  @override
  LibraryFilter get category => LibraryFilter.artists;
}

enum LibraryOrder { recent, name }

/// Feste Künstler oben in der Mediathek (Server: GET /library/pinned)
class LibraryPinned {
  const LibraryPinned({this.devArtists = const [], this.ownArtist});
  final List<ArtistRef> devArtists;
  final ArtistRef? ownArtist;
  factory LibraryPinned.fromJson(Map<String, dynamic> j) => LibraryPinned(
        devArtists: ((j['devArtists'] as List?) ?? const []).map((e) => ArtistRef.fromJson((e as Map).cast<String, dynamic>())).toList(),
        ownArtist: j['ownArtist'] == null ? null : ArtistRef.fromJson((j['ownArtist'] as Map).cast<String, dynamic>()),
      );
}

enum PinnedArtistKind { dev, own }

/// Reihenfolge der Mediathek:
///   1. Dev-Künstler  2. eigener Account-Künstler  3. Lieblingssongs  4. Downloads  5. alle weiteren Einträge.
/// Diese Funktion liefert 1.–2. (ohne Doppelte, in der höchsten zutreffenden Kategorie);
/// 3.–4. sind feste Kacheln; [libraryView] liefert 5. und lässt die hier gezeigten Künstler weg.
List<(ArtistRef, PinnedArtistKind)> pinnedArtists(LibraryPinned p) {
  final seen = <String>{};
  final out = <(ArtistRef, PinnedArtistKind)>[];
  for (final a in p.devArtists) {
    if (seen.add(a.id)) out.add((a, PinnedArtistKind.dev));
  }
  final own = p.ownArtist;
  if (own != null && seen.add(own.id)) out.add((own, PinnedArtistKind.own));
  return out;
}

/// Filtert die gemeinsame Eintragsliste (null = alles) und sortiert sie. [excludeIds]: bereits fest
/// oben angezeigte Künstler – jeder Eintrag erscheint nur einmal.
List<LibraryEntry> libraryView(List<LibraryEntry> all, {LibraryFilter? filter, LibraryOrder order = LibraryOrder.recent, Set<String> excludeIds = const {}}) {
  final list = (filter == null ? all : all.where((e) => e.category == filter)).where((e) => !(e is ArtistLibraryEntry && excludeIds.contains(e.id))).toList();
  switch (order) {
    case LibraryOrder.recent:
      final epoch = DateTime.fromMillisecondsSinceEpoch(0);
      // stabil: gleiche Zeitpunkte behalten die Reihenfolge des Servers
      final indexed = list.asMap().entries.toList()
        ..sort((a, b) {
          final c = (b.value.addedAt ?? epoch).compareTo(a.value.addedAt ?? epoch);
          return c != 0 ? c : a.key.compareTo(b.key);
        });
      return indexed.map((e) => e.value).toList();
    case LibraryOrder.name:
      return list..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
  }
}

/// Anzahl je Kategorie (für Chips und leere Kategorien)
Map<LibraryFilter, int> libraryCounts(List<LibraryEntry> all) => {for (final f in LibraryFilter.values) f: all.where((e) => e.category == f).length};
