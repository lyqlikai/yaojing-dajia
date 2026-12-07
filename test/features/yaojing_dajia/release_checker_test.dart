import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:clock/clock.dart';
import 'package:fake_async/fake_async.dart';

import 'package:Kelivo/features/yaojing_dajia/release_checker.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Map<String, dynamic> apiPayload() => {
  'tag_name': 'v1.2.0',
  'draft': false,
  'prerelease': false,
  'html_url': 'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
  'assets': [
    {
      'name': 'app.apk',
      'browser_download_url':
          'https://github.com/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app.apk',
    },
  ],
};

class _StalledClient extends http.BaseClient {
  var started = 0;
  var aborted = 0;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    started++;
    if (request is http.AbortableRequest) {
      request.abortTrigger?.then((_) => aborted++);
    }
    return Completer<http.StreamedResponse>().future;
  }
}

void main() {
  for (final retry in ['120', 'Sun, 06 Dec 2026 03:03:00 GMT']) {
    test(
      'Retry-After $retry prevents retries until cooldown expires',
      () async {
        var now = DateTime.utc(2026, 12, 6, 3);
        await withClock(Clock(() => now), () async {
          var calls = 0;
          final checker = YaojingReleaseChecker(
            client: MockClient((_) async {
              calls++;
              return http.Response(
                'blocked',
                429,
                headers: {'retry-after': retry},
              );
            }),
          );
          Future<void> check() => expectLater(
            checker.check(currentVersion: '1.0.0'),
            throwsA(anything),
          );
          await check();
          now = now.add(const Duration(seconds: 119));
          await check();
          expect(calls, 2);
          now = now.add(const Duration(seconds: 62));
          await check();
          expect(calls, 4);
        });
      },
    );
  }
  test('primary rate reset wins over shorter Retry-After', () async {
    var now = DateTime.utc(2026, 12, 6, 3);
    final reset =
        now.add(const Duration(seconds: 300)).millisecondsSinceEpoch ~/ 1000;
    await withClock(Clock(() => now), () async {
      var calls = 0;
      final checker = YaojingReleaseChecker(
        client: MockClient((_) async {
          calls++;
          return http.Response(
            'blocked',
            403,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': '$reset',
              'retry-after': '120',
            },
          );
        }),
      );
      Future<void> check() => expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(anything),
      );
      await check();
      now = now.add(const Duration(seconds: 299));
      await check();
      expect(calls, 2);
      now = now.add(const Duration(seconds: 2));
      await check();
      expect(calls, 4);
    });
  });
  test(
    'concurrent callers share one primary request and compare their own version',
    () async {
      var calls = 0;
      final pending = Completer<http.Response>();
      final checker = YaojingReleaseChecker(
        client: MockClient((_) {
          calls++;
          return pending.future;
        }),
      );
      final older = checker.check(currentVersion: '1.0.0');
      final newer = checker.check(currentVersion: '2.0.0');
      pending.complete(http.Response(jsonEncode(apiPayload()), 200));
      expect((await older).isNewer, isTrue);
      expect((await newer).isNewer, isFalse);
      expect(calls, 1);
    },
  );
  for (final location in [
    'https://evil.example/app.apk',
    'http://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
    'https://user:pass@github.com/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
    '/other/repo/releases/tag/v1.2.0',
    '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0-rc.1',
    '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0?secret=SECRET',
    '/',
  ]) {
    test('does not follow unsafe latest redirect $location', () async {
      var calls = 0;
      final checker = YaojingReleaseChecker(
        client: MockClient((request) async {
          calls++;
          expect(request.followRedirects, isFalse);
          expect(['api.github.com', 'github.com'], contains(request.url.host));
          return request.url.host == 'api.github.com'
              ? http.Response('proxy', 403)
              : http.Response('', 302, headers: {'location': location});
        }),
      );
      await expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(anything),
      );
      expect(calls, 2);
    });
  }
  for (final body in [
    '<html>gateway login SECRET</html>',
    '<a href="https://evil.example/app.apk">APK</a>',
    '<a href="/other/repo/releases/download/v1.2.0/app.apk">APK</a>',
    '<a href="/lyqlikai/yaojing-dajia/releases/download/v1.1.0/app.apk">APK</a>',
    '<a href="http://github.com/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app.apk">APK</a>',
    '<a href="/lyqlikai/yaojing-dajia/archive/refs/tags/v1.2.0.zip">source</a>',
  ]) {
    test(
      'invalid expanded assets is a failure, never no-update: $body',
      () async {
        final checker = YaojingReleaseChecker(
          client: MockClient((request) async {
            if (request.url.host == 'api.github.com') {
              return http.Response('proxy', 403);
            }
            if (request.url.path.endsWith('/latest')) {
              return http.Response(
                '',
                302,
                headers: {
                  'location': '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
                },
              );
            }
            return http.Response(body, 200);
          }),
        );
        await expectLater(
          checker.check(currentVersion: '1.2.0'),
          throwsA(isA<YaojingReleaseCheckException>()),
        );
      },
    );
  }
  test('stalled response bodies are bounded and aborted too', () {
    fakeAsync((async) {
      var aborted = 0;
      final checker = YaojingReleaseChecker(
        client: MockClient.streaming((request, _) async {
          final stream = StreamController<List<int>>();
          (request as http.AbortableRequest).abortTrigger?.then((_) {
            aborted++;
            stream.addError(http.RequestAbortedException(request.url));
            stream.close();
          });
          return http.StreamedResponse(
            stream.stream,
            request.url.host == 'api.github.com' ? 200 : 302,
            headers: {
              'location': '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
            },
          );
        }),
      );
      var failed = false;
      checker
          .check(currentVersion: '1.0.0')
          .then<void>(
            (_) {},
            onError: (Object _) {
              failed = true;
            },
          );
      async.flushMicrotasks();
      async.elapse(const Duration(seconds: 19));
      async.flushMicrotasks();
      expect(failed, isTrue);
      expect(aborted, 2);
      checker.close();
    });
  });
  for (final malformed in [
    {'draft': 'false'},
    {'prerelease': 'false'},
    {'draft': null},
    {'prerelease': null},
    {'name': <String, dynamic>{}},
  ]) {
    test('rejects malformed stable metadata fields $malformed', () async {
      final checker = YaojingReleaseChecker(
        client: MockClient(
          (request) async => request.url.host == 'api.github.com'
              ? http.Response(jsonEncode({...apiPayload(), ...malformed}), 200)
              : http.Response('blocked', 503),
        ),
      );
      await expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(anything),
      );
    });
  }
  test(
    'timeouts abort real requests instead of leaving proxy sockets pending',
    () {
      fakeAsync((async) {
        final client = _StalledClient();
        final checker = YaojingReleaseChecker(client: client);
        checker
            .check(currentVersion: '1.0.0')
            .then((_) {}, onError: (Object _) {});
        async.flushMicrotasks();
        async.elapse(const Duration(seconds: 7));
        async.flushMicrotasks();
        expect(client.aborted, 1);
        checker.close();
        async.flushMicrotasks();
        expect(client.aborted, client.started);
      });
    },
  );

  test(
    '403 JSON rate message is classified without exposing upstream text',
    () async {
      final checker = YaojingReleaseChecker(
        client: MockClient(
          (_) async => http.Response(
            '{"message":"API rate limit exceeded for SECRET"}',
            403,
            headers: {'content-type': 'application/json'},
          ),
        ),
      );
      await expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(
          predicate(
            (error) =>
                error.toString().contains('请求限流') &&
                !error.toString().contains('SECRET'),
          ),
        ),
      );
    },
  );
  test(
    'whole-domain proxy block is friendly and retains safe diagnostics',
    () async {
      final checker = YaojingReleaseChecker(
        client: MockClient(
          (_) async => http.Response(
            '<html>Proxy deny token=SECRET https://private/?key=SECRET</html>',
            403,
            headers: {
              'x-github-request-id': 'ABC:123',
              'x-untrusted': 'SECRET',
            },
          ),
        ),
      );
      await expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(
          predicate((error) {
            final text = error.toString();
            return text.contains('拒绝访问') &&
                text.contains('API HTTP 403') &&
                text.contains('网页 HTTP 403') &&
                text.contains('ABC:123') &&
                !text.contains('SECRET') &&
                !text.contains('<html>');
          }),
        ),
      );
    },
  );

  test('rate limited checks do not hammer either GitHub origin', () async {
    var calls = 0;
    final checker = YaojingReleaseChecker(
      client: MockClient((_) async {
        calls++;
        return http.Response(
          '{"message":"secondary rate limit"}',
          429,
          headers: {'retry-after': '120'},
        );
      }),
    );
    for (var i = 0; i < 4; i++) {
      await expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(anything),
      );
    }
    expect(calls, 2);
  });

  test('whole check including fallback bodies has bounded latency', () {
    fakeAsync((async) {
      final pending = Completer<http.Response>();
      final checker = YaojingReleaseChecker(
        client: MockClient((_) => pending.future),
      );
      var completed = false;
      checker
          .check(currentVersion: '1.0.0')
          .then(
            (_) => completed = true,
            onError: (Object _) => completed = true,
          );
      async.flushMicrotasks();
      for (var i = 0; i < 19; i++) {
        async.elapse(const Duration(seconds: 1));
        async.flushMicrotasks();
      }
      expect(completed, isTrue);
      pending.complete(http.Response('blocked', 503));
      async.flushMicrotasks();
      checker.close();
    });
  });

  for (final status in [403, 429, 500, 502, 503]) {
    test('proxy HTTP $status recovers real current metadata from web', () async {
      var calls = 0;
      final checker = YaojingReleaseChecker(
        client: MockClient((request) async {
          calls++;
          if (request.url.host == 'api.github.com') {
            return http.Response('<html>gateway</html>', status);
          }
          expect(request.followRedirects, isFalse);
          if (request.url.path.endsWith('/latest')) {
            return http.Response(
              '',
              302,
              headers: {
                'location': '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
              },
            );
          }
          return http.Response(
            '<a href="/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app.apk">APK</a>',
            200,
          );
        }),
      );
      expect((await checker.check(currentVersion: '1.2.0')).isNewer, isFalse);
      expect(calls, 3);
    });
  }
  for (final failure in [
    const SocketException('reset SECRET'),
    const HandshakeException('TLS SECRET'),
    TimeoutException('SECRET'),
  ]) {
    test('proxy transport ${failure.runtimeType} recovers using web', () async {
      final checker = YaojingReleaseChecker(
        client: MockClient((request) async {
          if (request.url.host == 'api.github.com') throw failure;
          if (request.url.path.endsWith('/latest')) {
            return http.Response(
              '',
              302,
              headers: {
                'location': '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
              },
            );
          }
          return http.Response(
            '<a href="/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app.apk">APK</a>',
            200,
          );
        }),
      );
      expect((await checker.check(currentVersion: '1.1.0')).isNewer, isTrue);
    });
  }
  for (final mutation in <Map<String, dynamic>>[
    {'tag_name': 'v1.2.0-rc.1'},
    {'draft': true},
    {'prerelease': true},
    {'tag_name': 123},
    {'html_url': 'https://evil.example/release'},
    {'html_url': 'https://github.com/other/repo/releases/tag/v1.2.0'},
    {
      'html_url':
          'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.1.0',
    },
    {'assets': 'not a list'},
    {
      'assets': [
        {
          'name': 'app.apk',
          'browser_download_url': 'https://evil.example/app.apk',
        },
      ],
    },
  ]) {
    test('rejects untrusted or unstable API payload $mutation', () async {
      final checker = YaojingReleaseChecker(
        client: MockClient(
          (request) async => request.url.host == 'api.github.com'
              ? http.Response(jsonEncode({...apiPayload(), ...mutation}), 200)
              : http.Response('unavailable', 503),
        ),
      );
      await expectLater(
        checker.check(currentVersion: '1.0.0'),
        throwsA(anything),
      );
    });
  }
  for (final primary in [
    http.Response('not json', 200),
    http.Response('[]', 200),
    http.Response('{}', 200),
  ]) {
    test(
      'invalid API response tries official web route: ${primary.body}',
      () async {
        final paths = <String>[];
        final checker = YaojingReleaseChecker(
          client: MockClient((request) async {
            paths.add(request.url.path);
            if (request.url.host == 'api.github.com') return primary;
            if (request.url.path.endsWith('/latest')) {
              return http.Response(
                '',
                302,
                headers: {
                  'location': '/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
                },
              );
            }
            return http.Response(
              '<a href="/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app.apk">APK</a>',
              200,
            );
          }),
        );
        expect((await checker.check(currentVersion: '1.0.0')).isNewer, isTrue);
        expect(paths.length, 3);
      },
    );
  }

  test('403 uses official latest redirect then matching expanded APK assets', () async {
    final requests = <Uri>[];
    final checker = YaojingReleaseChecker(
      client: MockClient((request) async {
        requests.add(request.url);
        expect(request.headers.containsKey('authorization'), isFalse);
        if (request.url.host == 'api.github.com') {
          return http.Response(
            '{"message":"API rate limit exceeded"}',
            403,
            headers: {'x-ratelimit-remaining': '0'},
          );
        }
        if (request.url.path.endsWith('/latest')) {
          return http.Response(
            '',
            302,
            headers: {
              'location':
                  'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
            },
          );
        }
        return http.Response(
          '<a href="/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app-release.apk">APK</a>',
          200,
        );
      }),
    );
    final release = await checker.check(currentVersion: '1.1.0');
    expect(release.tagName, 'v1.2.0');
    expect(release.isNewer, isTrue);
    expect(
      release.downloadUrl,
      'https://github.com/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app-release.apk',
    );
    expect(requests.map((uri) => uri.toString()), [
      'https://api.github.com/repos/lyqlikai/yaojing-dajia/releases/latest',
      'https://github.com/lyqlikai/yaojing-dajia/releases/latest',
      'https://github.com/lyqlikai/yaojing-dajia/releases/expanded_assets/v1.2.0',
    ]);
  });
  test(
    'reads the latest public release and selects its APK download asset',
    () async {
      Uri? requested;
      final checker = YaojingReleaseChecker(
        client: MockClient((request) async {
          requested = request.url;
          expect(request.headers['user-agent'], 'YaojingDajia-Android');
          expect(request.headers['accept'], 'application/vnd.github+json');
          expect(request.followRedirects, isFalse);
          return http.Response(
            jsonEncode({
              'tag_name': 'v1.2.0',
              'draft': false,
              'prerelease': false,
              'name': 'Version 1.2.0',
              'html_url':
                  'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
              'assets': [
                {
                  'name': 'app-release.apk',
                  'browser_download_url':
                      'https://github.com/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app-release.apk',
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json'},
          );
        }),
      );
      final release = await checker.check(currentVersion: '1.1.0');
      expect(requested?.path, '/repos/lyqlikai/yaojing-dajia/releases/latest');
      expect(release.isNewer, isTrue);
      expect(
        release.downloadUrl,
        'https://github.com/lyqlikai/yaojing-dajia/releases/download/v1.2.0/app-release.apk',
      );
    },
  );

  test(
    'does not advertise an update when the installed release is current',
    () async {
      final checker = YaojingReleaseChecker(
        client: MockClient(
          (_) async => http.Response(
            jsonEncode({
              'tag_name': 'v1.1.0',
              'draft': false,
              'prerelease': false,
              'html_url':
                  'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.1.0',
              'assets': [],
            }),
            200,
          ),
        ),
      );
      final release = await checker.check(currentVersion: '1.1.0');
      expect(release.isNewer, isFalse);
      expect(
        release.downloadUrl,
        'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.1.0',
      );
    },
  );
}
