import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/share/share_links.dart';
import '../../core/theme/tokens.dart';
import '../../core/utils/format.dart';
import '../../core/widgets/async_view.dart';
import '../../core/widgets/collection_header.dart';
import '../../l10n/l10n.dart';
import '../auth/auth_controller.dart';
import '../player/player_providers.dart';
import '../player/player_widgets.dart';
import 'catalog_providers.dart';
import 'models.dart';

final trackDetailProvider = FutureProvider.autoDispose.family<Track, String>((ref, id) async {
  final r = await requireApi(ref).get('tracks/$id');
  return Track.fromJson((r['track'] as Map).cast<String, dynamic>());
});

/// Ziel geteilter Song-Links (/track/{id}): Song ansehen und Wiedergabe starten
class TrackScreen extends ConsumerWidget {
  const TrackScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final v = ref.watch(trackDetailProvider(id));
    return Scaffold(
      extendBodyBehindAppBar: true,
      appBar: AppBar(backgroundColor: Colors.transparent),
      body: AsyncView(
        value: v,
        onRetry: () => ref.invalidate(trackDetailProvider(id)),
        builder: (t) {
          final s = context.s;
          final snap = ref.watch(playerSnapshotProvider);
          final active = snap.current?.id == t.id;
          final player = ref.read(playerProvider);
          return ListView(
            children: [
              CollectionHeader(
                imageId: t.coverImageId ?? t.release.coverImageId,
                title: t.title,
                overline: s.song,
                subtitle: InkWell(
                  onTap: () => context.push('/album/${t.release.id}'),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Text('${t.artistLine} • ${t.release.title}', style: const TextStyle(color: DColors.primaryHover, fontWeight: FontWeight.w600)),
                  ),
                ),
                meta: formatDuration(t.duration),
                playing: active && snap.playing,
                onPlay: !t.available
                    ? null
                    : () => active ? (snap.playing ? player.pause() : player.play()) : player.playTracks([t], contextType: 'track', contextId: t.id),
                actions: [
                  FavoriteButton(trackId: t.id),
                  Builder(
                    builder: (bc) => IconButton(
                      tooltip: s.share,
                      icon: const Icon(Icons.ios_share_rounded),
                      onPressed: () => shareContent(bc, apiBase: ref.read(apiProvider)?.apiBase ?? '', kind: ShareKind.track, id: t.id, title: t.title),
                    ),
                  ),
                  IconButton(tooltip: s.goToAlbum, icon: const Icon(Icons.album_rounded), onPressed: () => context.push('/album/${t.release.id}')),
                ],
              ),
              if (!t.available)
                Padding(padding: const EdgeInsets.all(DSpacing.l), child: Text(s.trackUnavailable, style: const TextStyle(color: DColors.danger))),
            ],
          );
        },
      ),
    );
  }
}
