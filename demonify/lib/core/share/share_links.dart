import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

import '../../l10n/l10n.dart';
import '../config/app_config.dart';
import '../theme/tokens.dart';

/// Teilbare Inhalte – dieselben HTTPS-Pfade wie in der Webversion. Mit installierter App öffnen
/// iOS (Universal Links) und Android (App Links) den Inhalt direkt in der App, sonst im Browser.
enum ShareKind { track, album, playlist, artist }

/// Stabiler Link aus der Serveradresse der Sitzung, z. B. https://demonify.thedemonlord333.me/album/{id}
String shareLink(String apiBase, ShareKind kind, String id) => '${AppConfig.originOf(apiBase)}/${kind.name}/$id';

/// Auswahl „Link kopieren“ oder „Teilen …“ (Systemdialog)
Future<void> shareContent(BuildContext context, {required String apiBase, required ShareKind kind, required String id, required String title}) async {
  final s = context.s;
  final link = shareLink(apiBase, kind, id);
  final box = context.findRenderObject() as RenderBox?;
  final origin = box != null && box.hasSize ? box.localToGlobal(Offset.zero) & box.size : null;
  await showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    useSafeArea: true,
    builder: (c) => Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(DSpacing.l, 0, DSpacing.l, DSpacing.s),
          child: Text(link, style: const TextStyle(color: DColors.textMuted), textAlign: TextAlign.center),
        ),
        ListTile(
          leading: const Icon(Icons.link_rounded),
          title: Text(s.shareCopyLink),
          onTap: () async {
            await Clipboard.setData(ClipboardData(text: link));
            if (c.mounted) Navigator.pop(c);
            if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(s.shareLinkCopied)));
          },
        ),
        ListTile(
          leading: const Icon(Icons.ios_share_rounded),
          title: Text(s.shareVia),
          onTap: () async {
            Navigator.pop(c);
            await SharePlus.instance.share(ShareParams(uri: Uri.parse(link), title: title, subject: title, sharePositionOrigin: origin));
          },
        ),
        const SizedBox(height: DSpacing.m),
      ],
    ),
  );
}
