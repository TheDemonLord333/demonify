import 'package:demonify/app.dart' show isContentLink;
import 'package:demonify/core/share/share_links.dart';
import 'package:demonify/core/theme/theme.dart';
import 'package:demonify/features/catalog/catalog_providers.dart';
import 'package:demonify/features/catalog/models.dart';
import 'package:demonify/features/downloads/download_manager.dart';
import 'package:demonify/features/library/library_model.dart';
import 'package:demonify/features/library/library_screen.dart';
import 'package:demonify/l10n/l10n.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fakes.dart';

const dev = ArtistRef(id: 'dev', name: 'Dev Band');
const own = ArtistRef(id: 'own', name: 'Mein Projekt');

final entries = <LibraryEntry>[
  PlaylistLibraryEntry(PlaylistSummary(id: 'p1', name: 'Playlist A', trackCount: 2, updatedAt: DateTime.utc(2026, 5, 1))),
  ArtistLibraryEntry(own, DateTime.utc(2026, 6, 1)), // eigener Künstler, dem man zusätzlich folgt
  ArtistLibraryEntry(dev, DateTime.utc(2026, 6, 2)), // Dev-Künstler, dem man folgt
  ArtistLibraryEntry(const ArtistRef(id: 'x', name: 'Gefolgt'), DateTime.utc(2026, 4, 1)),
  ReleaseLibraryEntry(
    const Release(id: 'r1', title: 'Album B', type: ReleaseType.album, albumArtist: ArtistRef(id: 'z', name: 'Z'), trackCount: 3),
    DateTime.utc(2026, 7, 1),
  ),
];

void main() {
  test('Dev-Künstler vor eigenem Künstler, ohne Doppelte (auch wenn beides zutrifft)', () {
    expect(pinnedArtists(const LibraryPinned(devArtists: [dev], ownArtist: own)).map((e) => (e.$1.id, e.$2)), [('dev', PinnedArtistKind.dev), ('own', PinnedArtistKind.own)]);
    // Eigener Künstler ist zugleich Dev-Künstler → nur einmal, als Dev-Künstler
    expect(pinnedArtists(const LibraryPinned(devArtists: [own], ownArtist: own)).map((e) => e.$2), [PinnedArtistKind.dev]);
    // Ohne eigenen Künstler
    expect(pinnedArtists(const LibraryPinned(devArtists: [dev])).map((e) => e.$1.id), ['dev']);
    expect(pinnedArtists(const LibraryPinned()), isEmpty);
  });

  test('übrige Einträge behalten ihre Sortierung und lassen feste Künstler weg', () {
    final ids = {'dev', 'own'};
    expect(libraryView(entries, excludeIds: ids).map((e) => e.id), ['r1', 'p1', 'x']);
    expect(libraryView(entries, filter: LibraryFilter.artists, excludeIds: ids).map((e) => e.id), ['x']);
    expect(libraryView(entries, order: LibraryOrder.name, excludeIds: ids).map((e) => e.name), ['Album B', 'Gefolgt', 'Playlist A']);
  });

  testWidgets('Mediathek-Reihenfolge: Dev-Künstler, eigener Künstler, Lieblingssongs, Downloads, Rest – Filter funktionieren', (t) async {
    t.view.physicalSize = const Size(1200, 2400);
    addTearDown(t.view.resetPhysicalSize);
    await t.pumpWidget(ProviderScope(
      overrides: [
        libraryEntriesProvider.overrideWith((ref) async => entries),
        libraryPinnedProvider.overrideWith((ref) async => const LibraryPinned(devArtists: [dev], ownArtist: own)),
        downloadsProvider.overrideWith(() => FakeDownloads({})),
      ],
      child: MaterialApp(
        theme: buildDemonifyTheme(),
        locale: const Locale('de'),
        localizationsDelegates: S.localizationsDelegates,
        supportedLocales: S.supportedLocales,
        home: const Scaffold(body: LibraryScreen()),
      ),
    ));
    await t.pumpAndSettle();
    double y(String text) => t.getTopLeft(find.text(text).first).dy;
    expect(y('Dev Band'), lessThan(y('Mein Projekt')));
    expect(y('Mein Projekt'), lessThan(y('Lieblingssongs')));
    expect(y('Lieblingssongs'), lessThan(y('Downloads')));
    expect(y('Downloads'), lessThan(y('Album B')));
    expect(y('Album B'), lessThan(y('Playlist A')));
    // Jeder Künstler nur einmal
    expect(find.text('Dev Band'), findsOneWidget);
    expect(find.text('Mein Projekt'), findsOneWidget);

    await t.tap(find.byKey(const ValueKey('library-filter-artists')));
    await t.pumpAndSettle();
    expect(find.text('Dev Band'), findsOneWidget);
    expect(find.text('Gefolgt'), findsOneWidget);
    expect(find.text('Lieblingssongs'), findsNothing);
    expect(find.text('Album B'), findsNothing);

    await t.tap(find.byKey(const ValueKey('library-filter-playlists')));
    await t.pumpAndSettle();
    expect(find.text('Dev Band'), findsNothing);
    expect(find.text('Lieblingssongs'), findsOneWidget);
    expect(find.text('Playlist A'), findsOneWidget);

    await t.tap(find.byKey(const ValueKey('library-filter-albums')));
    await t.pumpAndSettle();
    expect(find.text('Album B'), findsOneWidget);
    expect(find.text('Dev Band'), findsNothing);
    expect(t.takeException(), isNull);
  });

  test('teilbare Links und erkannte Inhaltsrouten', () {
    expect(shareLink('https://demonify.thedemonlord333.me/api/v1/', ShareKind.album, 'abc'), 'https://demonify.thedemonlord333.me/album/abc');
    const id = '6f6d0603-dc63-4c90-aedd-e8453ff285e4';
    for (final p in ['/track/$id', '/album/$id', '/playlist/$id', '/artist/$id']) {
      expect(isContentLink(p), isTrue, reason: p);
    }
    expect(isContentLink('/home'), isFalse);
    expect(isContentLink('/admin/users'), isFalse);
    expect(isContentLink('/track/kein-uuid'), isFalse);
  });

  test('Playlist-Details: Besitzer und Sichtbarkeit', () {
    final d = PlaylistDetail.fromJson({
      'playlist': {'id': 'p', 'name': 'X', 'trackCount': 0, 'visibility': 'PUBLIC', 'isOwner': false, 'owner': {'id': 'u', 'name': 'Chef'}, 'durationMs': 0},
      'entries': <dynamic>[],
    });
    expect(d.isOwner, isFalse);
    expect(d.ownerName, 'Chef');
    expect(d.playlist.isPublic, isTrue);
    // Ältere Antworten ohne Felder → privat, eigener Besitz
    final old = PlaylistDetail.fromJson({
      'playlist': {'id': 'p', 'name': 'X', 'trackCount': 0},
      'entries': <dynamic>[],
    });
    expect(old.isOwner, isTrue);
    expect(old.playlist.isPublic, isFalse);
  });
}
