import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'core/theme/theme.dart';
import 'features/admin/admin_screens.dart';
import 'features/admin/admin_upload_screen.dart';
import 'features/auth/auth_controller.dart';
import 'features/auth/login_screen.dart';
import 'features/auth/setup_screen.dart';
import 'features/catalog/artist_screen.dart';
import 'features/catalog/catalog_providers.dart';
import 'features/catalog/release_screen.dart';
import 'features/downloads/download_manager.dart';
import 'features/downloads/downloads_screen.dart';
import 'features/home/home_screen.dart';
import 'features/library/library_screen.dart';
import 'features/player/equalizer/eq_controller.dart';
import 'features/player/equalizer/equalizer_screen.dart';
import 'features/player/player_widgets.dart';
import 'features/playlists/playlist_screen.dart';
import 'features/search/search_screen.dart';
import 'features/settings/settings_controller.dart';
import 'features/settings/settings_screen.dart';
import 'features/shell/app_shell.dart';
import 'features/catalog/track_screen.dart';
import 'features/studio/studio_screen.dart';
import 'l10n/l10n.dart';

final _routerRefresh = ValueNotifier<int>(0);

/// Weiterleitungen rund um Anmeldung und Ersteinrichtung. Ein geöffneter Inhaltslink (Kaltstart über
/// Universal/App Link oder bei laufender App) wird über `?from=` durch Startbildschirm, Anmeldung und
/// Ersteinrichtung getragen und danach geöffnet.
String? authRedirect(AsyncValue<AuthSession?> auth, Uri uri, String loc) {
  final target = uri.toString();
  final from = uri.queryParameters['from'];
  final link = isContentLink(target) ? target : (from != null && isContentLink(from) ? from : null);
  String withFrom(String path) => link == null ? path : '$path?from=${Uri.encodeComponent(link)}';
  if (auth.isLoading && !auth.hasValue) return loc == '/splash' ? null : withFrom('/splash');
  final session = auth.value;
  if (session == null) return loc == '/login' ? null : withFrom('/login');
  if (session.needsSetup) return loc == '/setup' ? null : withFrom('/setup');
  if (loc == '/login' || loc == '/splash' || loc == '/setup') return link ?? '/home';
  // Sichtbarkeit ist kein Schutz – die API prüft jede Berechtigung serverseitig
  if (loc.startsWith('/admin') && !session.user.isAdmin) return '/home';
  return null;
}

/// Inhaltsrouten, die per Link geöffnet werden können (iOS Universal Links / Android App Links)
bool isContentLink(String location) => RegExp(r'^/(track|album|playlist|artist|release)/[0-9a-fA-F-]{36}$').hasMatch(Uri.parse(location).path);

final routerProvider = Provider<GoRouter>((ref) {
  ref.listen(authProvider, (_, _) => _routerRefresh.value++);
  final rootKey = GlobalKey<NavigatorState>();
  final shellKey = GlobalKey<NavigatorState>();

  Page<void> fade(Widget child, GoRouterState st) => NoTransitionPage(key: st.pageKey, child: child);

  return GoRouter(
    navigatorKey: rootKey,
    initialLocation: '/home',
    refreshListenable: _routerRefresh,
    redirect: (context, state) {
      final r = authRedirect(ref.read(authProvider), state.uri, state.matchedLocation);
      if (r == null) rememberTab(state.matchedLocation);
      return r;
    },
    routes: [
      GoRoute(path: '/splash', builder: (c, s) => const _Splash()),
      GoRoute(path: '/login', builder: (c, s) => const LoginScreen()),
      GoRoute(path: '/setup', builder: (c, s) => const SetupScreen()),
      GoRoute(
        path: '/player',
        parentNavigatorKey: rootKey,
        pageBuilder: (c, s) => CustomTransitionPage(
          key: s.pageKey,
          child: const PlayerScreen(),
          transitionsBuilder: (c, a, _, child) => SlideTransition(
            position: Tween(begin: const Offset(0, 1), end: Offset.zero).chain(CurveTween(curve: Curves.easeOutCubic)).animate(a),
            child: child,
          ),
        ),
      ),
      GoRoute(path: '/queue', parentNavigatorKey: rootKey, builder: (c, s) => const QueueScreen()),
      ShellRoute(
        navigatorKey: shellKey,
        builder: (c, s, child) => AppShell(location: s.matchedLocation, child: child),
        routes: [
          GoRoute(path: '/home', pageBuilder: (c, s) => fade(const HomeScreen(), s)),
          GoRoute(path: '/search', pageBuilder: (c, s) => fade(const SearchScreen(), s)),
          GoRoute(path: '/library', pageBuilder: (c, s) => fade(const LibraryScreen(), s)),
          GoRoute(path: '/catalog', builder: (c, s) => const CatalogBrowseScreen()),
          GoRoute(path: '/release/:id', builder: (c, s) => ReleaseScreen(id: s.pathParameters['id']!)),
          // Teilbare Links (gleiche Pfade wie die Webversion, öffnen per Universal/App Link die App)
          GoRoute(path: '/album/:id', builder: (c, s) => ReleaseScreen(id: s.pathParameters['id']!)),
          GoRoute(path: '/track/:id', builder: (c, s) => TrackScreen(id: s.pathParameters['id']!)),
          GoRoute(path: '/studio', pageBuilder: (c, s) => fade(const StudioScreen(), s)),
          GoRoute(path: '/artist/:id', builder: (c, s) => ArtistScreen(id: s.pathParameters['id']!)),
          GoRoute(path: '/playlist/:id', builder: (c, s) => PlaylistScreen(id: s.pathParameters['id']!)),
          GoRoute(path: '/favorites', builder: (c, s) => const FavoritesScreen()),
          GoRoute(path: '/downloads', builder: (c, s) => const DownloadsScreen()),
          GoRoute(path: '/settings', builder: (c, s) => const SettingsScreen()),
          GoRoute(path: '/settings/equalizer', builder: (c, s) => const EqualizerScreen()),
          GoRoute(path: '/admin', pageBuilder: (c, s) => fade(const AdminHomeScreen(), s)),
          GoRoute(path: '/admin/artists', builder: (c, s) => const AdminArtistsScreen()),
          GoRoute(path: '/admin/upload', builder: (c, s) => const AdminUploadScreen()),
          GoRoute(path: '/admin/releases', builder: (c, s) => const AdminReleasesScreen()),
          GoRoute(path: '/admin/releases/:id', builder: (c, s) => AdminReleaseDetailScreen(id: s.pathParameters['id']!)),
          GoRoute(path: '/admin/users', builder: (c, s) => const AdminUsersScreen()),
          GoRoute(path: '/admin/jobs', builder: (c, s) => const AdminJobsScreen()),
        ],
      ),
    ],
  );
});

class DemonifyApp extends ConsumerWidget {
  const DemonifyApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);
    // Dauerhafte Dienste aktiv halten (Downloads, Equalizer, Einstellungen, Favoriten)
    ref.watch(downloadsProvider);
    ref.watch(equalizerProvider);
    ref.watch(settingsProvider);
    ref.watch(favoritesProvider);
    return MaterialApp.router(
      title: 'Demonify',
      debugShowCheckedModeBanner: false,
      theme: buildDemonifyTheme(),
      darkTheme: buildDemonifyTheme(),
      themeMode: ThemeMode.dark,
      routerConfig: router,
      builder: (c, child) => _AccountRefresh(child: child ?? const SizedBox()),
      locale: const Locale('de'),
      supportedLocales: S.supportedLocales,
      localizationsDelegates: const [
        S.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash();
  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: ClipRRect(borderRadius: BorderRadius.circular(24), child: Image.asset('assets/icon/app_icon.png', width: 96, height: 96)),
        ),
      );
}

/// Rollenänderungen (z. B. zum Admin gemacht) und Kontodaten beim Zurückkehren in die App übernehmen.
/// Berechtigungen prüft der Server ohnehin bei jeder Anfrage; hier geht es um die passende Navigation.
class _AccountRefresh extends ConsumerStatefulWidget {
  const _AccountRefresh({required this.child});
  final Widget child;
  @override
  ConsumerState<_AccountRefresh> createState() => _AccountRefreshState();
}

class _AccountRefreshState extends ConsumerState<_AccountRefresh> {
  late final AppLifecycleListener _l = AppLifecycleListener(onResume: () {
    final session = ref.read(authProvider).value;
    if (session != null && !session.offline) {
      ref.read(authProvider.notifier).refreshAccount().catchError((_) {});
      ref.invalidate(libraryPinnedProvider);
    }
  });

  @override
  void initState() {
    super.initState();
    _l;
  }

  @override
  void dispose() {
    _l.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
