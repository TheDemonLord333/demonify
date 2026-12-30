import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../auth/auth_controller.dart';
import '../catalog/catalog_providers.dart';
import '../catalog/models.dart';

/// Künstlerbereich: eigener Account-Künstler (höchstens einer pro Konto) und seine Veröffentlichungen
class StudioData {
  const StudioData({this.artist, this.releases = const [], this.trackCount = 0});
  final ArtistRef? artist;
  final List<Release> releases;
  final int trackCount;
  factory StudioData.fromJson(Map<String, dynamic> j) => StudioData(
        artist: j['artist'] == null ? null : ArtistRef.fromJson((j['artist'] as Map).cast<String, dynamic>()),
        releases: ((j['releases'] as List?) ?? const []).map((e) => Release.fromJson((e as Map).cast<String, dynamic>())).toList(),
        trackCount: (j['trackCount'] as num?)?.toInt() ?? 0,
      );
}

final studioProvider = FutureProvider.autoDispose<StudioData>((ref) async => StudioData.fromJson(await requireApi(ref).get('studio')));

class StudioActions {
  StudioActions(this._ref);
  final Ref _ref;
  void _refresh() {
    _ref.invalidate(studioProvider);
    _ref.invalidate(libraryPinnedProvider);
  }

  Future<void> createArtist(String name) async {
    await _ref.read(apiProvider)!.post('studio/artist', {'name': name});
    _refresh();
  }

  Future<void> renameArtist(String name) async {
    await _ref.read(apiProvider)!.patch('studio/artist', {'name': name});
    _refresh();
  }

  Future<Map<String, dynamic>> deletePreview() => _ref.read(apiProvider)!.get('studio/artist/delete-preview');

  Future<void> deleteArtist() async {
    await _ref.read(apiProvider)!.delete('studio/artist');
    _refresh();
  }

  Future<void> deleteRelease(String id) async {
    await _ref.read(apiProvider)!.delete('studio/releases/$id');
    _refresh();
  }
}

final studioActionsProvider = Provider<StudioActions>(StudioActions.new);
