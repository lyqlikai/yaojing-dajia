import 'package:Kelivo/features/yaojing_dajia/server_api.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
          (_) async => null,
        );
  });

  test('private bytes reject redirects without forwarding a session', () async {
    final api = YaojingServerApi(
      client: MockClient((request) async {
        expect(request.followRedirects, isFalse);
        return http.Response(
          '',
          302,
          headers: {'location': 'https://other.example'},
        );
      }),
    );
    addTearDown(api.close);
    await api.setServerUrl('https://example.com');
    await expectLater(
      api.getBytes('/media/test'),
      throwsA(isA<YaojingApiException>()),
    );
  });
  test(
    'server errors with HTML retain HTTP status instead of JSON parse errors',
    () async {
      final api = YaojingServerApi(
        client: MockClient(
          (_) async => http.Response('<html>gateway unavailable</html>', 502),
        ),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await expectLater(
        api.get('/me'),
        throwsA(
          isA<YaojingApiException>().having((e) => e.statusCode, 'status', 502),
        ),
      );
    },
  );

  test('streaming HTML errors preserve gateway HTTP status', () async {
    final api = YaojingServerApi(
      client: MockClient(
        (_) async => http.Response('<html>bad gateway</html>', 502),
      ),
    );
    addTearDown(api.close);
    await api.setServerUrl('https://example.com');
    await expectLater(
      api.sendMessage(conversationId: 'test', content: 'hello').toList(),
      throwsA(
        isA<YaojingApiException>().having((e) => e.statusCode, 'status', 502),
      ),
    );
  });

  test('expired remote session does not prevent local logout', () async {
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/auth/login')) {
          return http.Response('{"accessToken":"test-session"}', 200);
        }
        return http.Response('{"error":"unauthorized"}', 401);
      }),
    );
    addTearDown(api.close);
    await api.setServerUrl('https://example.com');
    await api.login(username: 'tester', password: 'test-only-password');
    expect(api.isAuthenticated, isTrue);
    await api.logout();
    expect(api.isAuthenticated, isFalse);
  });

  test(
    'media requests attach idempotency keys and read private bytes',
    () async {
      final requests = <http.BaseRequest>[];
      final api = YaojingServerApi(
        client: MockClient((request) async {
          requests.add(request);
          if (request.url.path.endsWith('/auth/login')) {
            return http.Response('{"accessToken":"test-session"}', 200);
          }
          if (request.method == 'POST') {
            return http.Response('{"id":"task-1"}', 202);
          }
          return http.Response.bytes(
            [1, 2, 3],
            200,
            headers: {'content-type': 'image/png'},
          );
        }),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await api.login(username: 'tester', password: 'password');

      await api.post(
        '/media-tasks/images',
        {'prompt': 'a cat'},
        headers: {'Idempotency-Key': 'request-1'},
      );
      final bytes = await api.getBytes('/media/task-1');

      expect(requests[1].headers['idempotency-key'], 'request-1');
      expect(requests.last.headers['authorization'], 'Bearer test-session');
      expect(bytes.bodyBytes, [1, 2, 3]);
      expect(bytes.headers['content-type'], 'image/png');
    },
  );

  test(
    'successful non-object responses are rejected rather than silently accepted',
    () async {
      final api = YaojingServerApi(
        client: MockClient((_) async => http.Response('[]', 200)),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await expectLater(api.get('/me'), throwsA(isA<FormatException>()));
    },
  );
}
