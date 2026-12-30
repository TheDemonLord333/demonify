import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/network/api_exception.dart';
import '../../core/share/share_links.dart';
import '../../core/theme/tokens.dart';
import '../../core/widgets/async_view.dart';
import '../../core/widgets/cover_image.dart';
import '../../l10n/l10n.dart';
import '../admin/admin_upload_screen.dart';
import '../auth/auth_controller.dart';
import '../catalog/models.dart';
import 'studio_providers.dart';

/// Bereich „Künstler“: ohne eigenen Künstler → „Künstler erstellen“; sonst eigene Künstlermediathek
/// (Songs/Singles, Alben, EPs) mit Upload-Schaltfläche. Der Upload ist fest an den eigenen Künstler gebunden.
class StudioScreen extends ConsumerWidget {
  const StudioScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = context.s;
    final v = ref.watch(studioProvider);
    final offline = ref.watch(authProvider).value?.offline == true;
    return Scaffold(
      appBar: AppBar(title: Text(s.navStudio)),
      body: offline
          ? EmptyView(icon: Icons.cloud_off_rounded, title: s.offlineBanner)
          : AsyncView(
              value: v,
              onRetry: () => ref.invalidate(studioProvider),
              builder: (d) => d.artist == null ? const _CreateArtist() : _OwnArtist(data: d),
            ),
      floatingActionButton: v.value?.artist == null || offline
          ? null
          : FloatingActionButton.extended(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => AdminUploadScreen(studioArtist: v.value!.artist))).then((_) => ref.invalidate(studioProvider)),
              icon: const Icon(Icons.upload_rounded),
              label: Text(s.studioUpload),
            ),
    );
  }
}

class _CreateArtist extends ConsumerStatefulWidget {
  const _CreateArtist();
  @override
  ConsumerState<_CreateArtist> createState() => _CreateArtistState();
}

class _CreateArtistState extends ConsumerState<_CreateArtist> {
  final _name = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    if (_name.text.trim().isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(studioActionsProvider).createArtist(_name.text.trim());
    } catch (e) {
      if (mounted) setState(() => _error = errorText(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = context.s;
    return ListView(
      padding: const EdgeInsets.all(DSpacing.xl),
      children: [
        const Icon(Icons.mic_external_on_rounded, size: 64, color: DColors.primaryHover),
        const SizedBox(height: DSpacing.l),
        Text(s.studioCreateTitle, textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineSmall),
        const SizedBox(height: DSpacing.s),
        Text(s.studioCreateIntro, textAlign: TextAlign.center, style: const TextStyle(color: DColors.textMuted)),
        const SizedBox(height: DSpacing.xl),
        TextField(
          controller: _name,
          maxLength: 200,
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => _create(),
          decoration: InputDecoration(labelText: s.studioArtistName, errorText: _error, errorMaxLines: 3),
        ),
        const SizedBox(height: DSpacing.m),
        FilledButton(onPressed: _busy ? null : _create, child: Text(s.studioCreate)),
      ],
    );
  }
}

class _OwnArtist extends ConsumerWidget {
  const _OwnArtist({required this.data});
  final StudioData data;

  Future<void> _run(BuildContext context, Future<void> Function() f) async {
    try {
      await f();
    } catch (e) {
      if (context.mounted) showSnack(context, errorText(e));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = context.s;
    final a = data.artist!;
    final actions = ref.read(studioActionsProvider);
    final apiBase = ref.read(apiProvider)?.apiBase ?? '';
    final groups = [
      (ReleaseType.single, s.studioSingles),
      (ReleaseType.album, s.typeAlbums),
      (ReleaseType.ep, s.typeEps),
    ];
    return RefreshIndicator(
      onRefresh: () => ref.refresh(studioProvider.future),
      child: ListView(
        padding: const EdgeInsets.only(bottom: 96),
        children: [
          const SizedBox(height: DSpacing.l),
          Center(child: CoverImage(imageId: a.imageId, size: 144, circle: true, icon: Icons.person_rounded)),
          const SizedBox(height: DSpacing.m),
          Text(a.name, textAlign: TextAlign.center, style: Theme.of(context).textTheme.headlineMedium),
          Text(s.studioStats(data.releases.length, data.trackCount), textAlign: TextAlign.center, style: const TextStyle(color: DColors.textMuted)),
          const SizedBox(height: DSpacing.m),
          Wrap(
            alignment: WrapAlignment.center,
            spacing: DSpacing.s,
            children: [
              OutlinedButton.icon(onPressed: () => context.push('/artist/${a.id}'), icon: const Icon(Icons.open_in_new_rounded), label: Text(s.studioPublicPage)),
              Builder(
                builder: (bc) => OutlinedButton.icon(
                  onPressed: () => shareContent(bc, apiBase: apiBase, kind: ShareKind.artist, id: a.id, title: a.name),
                  icon: const Icon(Icons.ios_share_rounded),
                  label: Text(s.share),
                ),
              ),
              PopupMenuButton<String>(
                tooltip: s.moreActions,
                onSelected: (v) async {
                  if (v == 'rename') {
                    final ctrl = TextEditingController(text: a.name);
                    final name = await showDialog<String>(
                      context: context,
                      builder: (c) => AlertDialog(
                        title: Text(s.studioRename),
                        content: TextField(controller: ctrl, autofocus: true, maxLength: 200),
                        actions: [
                          TextButton(onPressed: () => Navigator.pop(c), child: Text(s.cancel)),
                          FilledButton(onPressed: () => Navigator.pop(c, ctrl.text.trim()), child: Text(s.save)),
                        ],
                      ),
                    );
                    if (name != null && name.isNotEmpty && name != a.name && context.mounted) await _run(context, () => actions.renameArtist(name));
                  } else if (v == 'delete' && context.mounted) {
                    await _run(context, () async {
                      final p = await actions.deletePreview();
                      if (!context.mounted) return;
                      final ok = await showDialog<bool>(
                        context: context,
                        builder: (c) => AlertDialog(
                          title: Text(s.studioDeleteTitle(a.name)),
                          content: Text(s.studioDeleteMessage((p['ownReleases'] as num).toInt(), (p['ownTracks'] as num).toInt(), (p['otherReleases'] as num).toInt())),
                          actions: [
                            TextButton(onPressed: () => Navigator.pop(c, false), child: Text(s.cancel)),
                            FilledButton(style: FilledButton.styleFrom(backgroundColor: DColors.danger), onPressed: () => Navigator.pop(c, true), child: Text(s.delete)),
                          ],
                        ),
                      );
                      if (ok == true) await actions.deleteArtist();
                    });
                  }
                },
                itemBuilder: (c) => [
                  PopupMenuItem(value: 'rename', child: Text(s.studioRename)),
                  PopupMenuItem(value: 'delete', child: Text(s.studioDelete, style: const TextStyle(color: DColors.danger))),
                ],
              ),
            ],
          ),
          for (final (type, label) in groups) ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(DSpacing.l, DSpacing.xl, DSpacing.l, DSpacing.s),
              child: Text(label, style: Theme.of(context).textTheme.titleLarge),
            ),
            if (data.releases.where((r) => r.type == type).isEmpty)
              Padding(padding: const EdgeInsets.symmetric(horizontal: DSpacing.l), child: Text(s.studioNothingYet, style: const TextStyle(color: DColors.textMuted)))
            else
              for (final r in data.releases.where((r) => r.type == type))
                ListTile(
                  leading: CoverImage(imageId: r.coverImageId, size: 52),
                  title: Text(r.title, maxLines: 1, overflow: TextOverflow.ellipsis),
                  subtitle: Text([if (r.year != null) '${r.year}', s.trackCount(r.trackCount)].join(' • ')),
                  onTap: () => context.push('/album/${r.id}'),
                  trailing: PopupMenuButton<String>(
                    tooltip: s.moreActions,
                    onSelected: (_) async {
                      final ok = await showDialog<bool>(
                        context: context,
                        builder: (c) => AlertDialog(
                          title: Text(s.studioDeleteReleaseTitle(r.title)),
                          content: Text(s.studioDeleteReleaseMessage),
                          actions: [
                            TextButton(onPressed: () => Navigator.pop(c, false), child: Text(s.cancel)),
                            FilledButton(style: FilledButton.styleFrom(backgroundColor: DColors.danger), onPressed: () => Navigator.pop(c, true), child: Text(s.delete)),
                          ],
                        ),
                      );
                      if (ok == true && context.mounted) await _run(context, () => actions.deleteRelease(r.id));
                    },
                    itemBuilder: (c) => [PopupMenuItem(value: 'delete', child: Text(s.delete, style: const TextStyle(color: DColors.danger)))],
                  ),
                ),
          ],
          if (data.releases.isEmpty)
            Padding(
              padding: const EdgeInsets.all(DSpacing.l),
              child: Text(s.studioFirstUploadHint, textAlign: TextAlign.center, style: const TextStyle(color: DColors.textMuted)),
            ),
        ],
      ),
    );
  }
}
