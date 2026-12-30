import 'package:demonify/app.dart';
import 'package:demonify/core/network/api_client.dart';
import 'package:demonify/core/storage/secure_store.dart';
import 'package:demonify/features/auth/auth_controller.dart';
import 'package:demonify/features/catalog/models.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

AuthSession session({bool mustChange = false, bool admin = false}) {
  final stored = StoredSession(apiBase: 'https://demonify.thedemonlord333.me/api/v1/', accessToken: 'a', accessExpiresAt: DateTime.now(), refreshToken: 'r', user: const {});
  return AuthSession(
    api: ApiClient(session: stored, store: SecureStore(), onSessionExpired: () {}),
    user: AppUser(id: 'u1', username: 'lena', isAdmin: admin, mustChangePassword: mustChange, emailVerified: true),
  );
}

const id = '6f6d0603-dc63-4c90-aedd-e8453ff285e4';
const loading = AsyncLoading<AuthSession?>();
const loggedOut = AsyncData<AuthSession?>(null);

/// Simuliert den Router: so lange weiterleiten, bis keine Weiterleitung mehr nötig ist
String resolve(AsyncValue<AuthSession?> auth, String location) {
  var loc = location;
  for (var i = 0; i < 5; i++) {
    final uri = Uri.parse(loc);
    final next = authRedirect(auth, uri, uri.path);
    if (next == null) return loc;
    loc = next;
  }
  throw StateError('Weiterleitungsschleife: $loc');
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final enc = Uri.encodeComponent;

  test('Kaltstart über Link: Startbildschirm → Anmeldung → Inhalt', () {
    final splash = resolve(loading, '/album/$id');
    expect(splash, '/splash?from=${enc('/album/$id')}');
    final login = resolve(loggedOut, splash);
    expect(login, '/login?from=${enc('/album/$id')}');
    expect(resolve(AsyncData(session()), login), '/album/$id');
  });

  test('Kaltstart angemeldet: Startbildschirm → direkt zum Inhalt', () {
    final splash = resolve(loading, '/track/$id');
    expect(resolve(AsyncData(session()), splash), '/track/$id');
  });

  test('laufende App: Link wird sofort geöffnet', () {
    for (final p in ['/track/$id', '/album/$id', '/playlist/$id', '/artist/$id']) {
      expect(resolve(AsyncData(session()), p), p);
    }
  });

  test('Ersteinrichtung behält das Ziel', () {
    final setup = resolve(AsyncData(session(mustChange: true)), '/playlist/$id');
    expect(setup, '/setup?from=${enc('/playlist/$id')}');
    expect(resolve(AsyncData(session()), setup), '/playlist/$id');
  });

  test('ohne Link: Startseite; Verwaltung nur für Admins', () {
    expect(resolve(loggedOut, '/home'), '/login');
    expect(resolve(AsyncData(session()), '/login'), '/home');
    expect(resolve(AsyncData(session()), '/admin/users'), '/home');
    expect(resolve(AsyncData(session(admin: true)), '/admin/users'), '/admin/users');
    // Manipulierte Weiterleitung auf Nicht-Inhalt wird ignoriert
    expect(resolve(AsyncData(session()), '/login?from=${enc('/admin/users')}'), '/home');
  });
}
