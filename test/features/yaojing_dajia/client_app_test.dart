import 'dart:async';
import 'dart:convert';

import 'package:Kelivo/features/yaojing_dajia/client_app.dart';
import 'package:Kelivo/features/yaojing_dajia/server_api.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _storage = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');
const _conversation = {
  'id': 'chat-1',
  'title': 'Test conversation',
  'type': 'private',
  'members': [
    {'id': 'fairy', 'name': 'Fairy'},
  ],
};

void _storedSession() {
  SharedPreferences.setMockInitialValues({
    'yaojing.server_url': 'https://first.example',
  });
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(
        _storage,
        (call) async => call.method == 'read' ? 'token' : null,
      );
}

Map<String, dynamic> _payload(http.BaseRequest request) =>
    switch (request.url.path) {
      '/api/v1/me' => {'id': 'owner'},
      '/api/v1/conversations' => {
        'items': [_conversation],
      },
      _ => {'items': <Map<String, dynamic>>[]},
    };

http.Response _json(Object payload, [int status = 200]) => http.Response(
  jsonEncode(payload),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

http.StreamedResponse _streamJson(Object payload, [int status = 200]) =>
    http.StreamedResponse(
      Stream.value(utf8.encode(jsonEncode(payload))),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

Future<void> _openChat(WidgetTester tester, YaojingServerApi api) async {
  _storedSession();
  await tester.pumpWidget(YaojingDajiaApp(api: api));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Test conversation'));
  await tester.pumpAndSettle();
}

Future<void> _send(WidgetTester tester, [String text = 'Hello']) async {
  await tester.enterText(find.byType(TextField), text);
  await tester.tap(find.byIcon(Icons.send));
  await tester.pump();
}

class _StreamingApi extends YaojingServerApi {
  _StreamingApi(this.events, {required super.client});

  final Stream<Map<String, dynamic>> events;

  @override
  Stream<Map<String, dynamic>> sendMessage({
    required String conversationId,
    required String content,
    String? speakerId,
  }) => events;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const storage = MethodChannel('plugins.it_nomads.com/flutter_secure_storage');

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storage, (_) async => null);
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storage, null);
  });

  testWidgets('storage restore failure leaves loading and allows onboarding', (
    tester,
  ) async {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storage, (_) async {
          throw PlatformException(
            code: 'locked',
            message: 'Storage unavailable',
          );
        });

    await tester.pumpWidget(const YaojingDajiaApp());
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byType(CircularProgressIndicator), findsNothing);
    expect(find.text('检查服务器'), findsOneWidget);
    expect(find.textContaining('Storage unavailable'), findsOneWidget);
  });

  for (final succeeds in [true, false]) {
    testWidgets('authentication completion after dispose is safe ($succeeds)', (
      tester,
    ) async {
      final response = Completer<http.Response>();
      var loginStarted = false;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/setup/status')) {
            return http.Response('{"initialized":true}', 200);
          }
          loginStarted = true;
          return response.future;
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextField, '服务器 HTTPS 地址'),
        'https://first.example',
      );
      await tester.tap(find.text('检查服务器'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, '用户名'), 'owner');
      await tester.enterText(find.widgetWithText(TextField, '密码'), 'secret');
      await tester.tap(find.text('登录'));
      await tester.pump();
      expect(loginStarted, isTrue);
      await tester.pumpWidget(const SizedBox.shrink());
      response.complete(
        http.Response(
          succeeds ? '{"accessToken":"token"}' : '{"message":"Login failed"}',
          succeeds ? 200 : 401,
        ),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('offline restore preserves the session and reports the failure', (
    tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'yaojing.server_url': 'https://first.example',
    });
    final storageCalls = <String>[];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(storage, (call) async {
          storageCalls.add(call.method);
          return call.method == 'read' ? 'token' : null;
        });
    final requests = <String>[];
    final api = YaojingServerApi(
      client: MockClient((request) async {
        requests.add(request.url.path);
        throw http.ClientException('Server offline');
      }),
    );
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('检查服务器'), findsOneWidget);
    expect(find.textContaining('Server offline'), findsOneWidget);
    expect(api.isAuthenticated, isTrue);
    expect(storageCalls, isNot(contains('delete')));
    expect(requests, ['/api/v1/me']);
  });

  testWidgets('failed remote logout still signs out locally and warns', (
    tester,
  ) async {
    _storedSession();
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/auth/logout')) {
          return _json({'message': 'Remote logout unavailable'}, 503);
        }
        return _json(_payload(request));
      }),
    );
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('设置').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('退出登录'));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('检查服务器'), findsOneWidget);
    expect(find.textContaining('Remote logout unavailable'), findsOneWidget);
    expect(api.isAuthenticated, isFalse);
  });

  testWidgets(
    'leaving chat cancels streaming and does not reload disposed chat',
    (tester) async {
      var cancelled = false;
      final events = StreamController<Map<String, dynamic>>(
        onCancel: () => cancelled = true,
      );
      var historyLoads = 0;
      final api = _StreamingApi(
        events.stream,
        client: MockClient.streaming((request, body) async {
          await body.drain<void>();
          if (request.url.path.endsWith('/messages')) {
            historyLoads++;
          }
          return _streamJson(_payload(request));
        }),
      );
      await _openChat(tester, api);
      await _send(tester);
      events.add({'type': 'delta', 'text': 'Partial'});
      await tester.pump();
      expect(find.text('Partial'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      final cancelledOnPop = cancelled;
      events.add({'type': 'delta', 'text': ' late'});
      await tester.pump();
      unawaited(events.close());
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(cancelledOnPop, isTrue);
      expect(historyLoads, 1);
    },
  );

  testWidgets(
    'rejected send reconciles history, restores draft, and keeps error',
    (tester) async {
      var historyLoads = 0;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/messages')) {
            if (request.method == 'POST') {
              return _json({'message': 'Message rejected'}, 403);
            }
            historyLoads++;
          }
          return _json(_payload(request));
        }),
      );
      await _openChat(tester, api);
      await _send(tester, 'Rejected draft');
      await tester.pumpAndSettle();

      expect(historyLoads, 2);
      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is SelectableText && widget.data == 'Rejected draft',
        ),
        findsNothing,
      );
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        'Rejected draft',
      );
      expect(find.text('Message rejected'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'stream failure keeps unsaved partial output visibly incomplete',
    (tester) async {
      final events = StreamController<List<int>>();
      var historyLoads = 0;
      final api = YaojingServerApi(
        client: MockClient.streaming((request, body) async {
          await body.drain<void>();
          if (request.url.path.endsWith('/messages')) {
            if (request.method == 'POST') {
              return http.StreamedResponse(events.stream, 200);
            }
            historyLoads++;
            return _streamJson({
              'items': historyLoads == 1
                  ? []
                  : [
                      {'id': 'user-1', 'role': 'user', 'content': 'Hello'},
                    ],
            });
          }
          return _streamJson(_payload(request));
        }),
      );
      await _openChat(tester, api);
      await _send(tester);
      events.add(
        utf8.encode('data: {"type":"delta","text":"Partial answer"}\n\n'),
      );
      await tester.pump();
      events.add(
        utf8.encode('data: {"type":"error","message":"Generation failed"}\n\n'),
      );
      unawaited(events.close());
      await tester.pumpAndSettle();

      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is SelectableText && widget.data == 'Partial answer',
        ),
        findsOneWidget,
      );
      expect(find.text('生成中断 · 未确认保存'), findsOneWidget);
      expect(find.textContaining('Generation failed'), findsOneWidget);
      expect(
        find.byWidgetPredicate(
          (widget) => widget is SelectableText && widget.data == 'Hello',
        ),
        findsOneWidget,
      );
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        isEmpty,
      );
      expect(historyLoads, 2);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'failed reconciliation never confirms the optimistic rejected message',
    (tester) async {
      var historyLoads = 0;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/messages')) {
            if (request.method == 'POST') {
              return _json({'message': 'Original send failure'}, 403);
            }
            historyLoads++;
            if (historyLoads > 1) {
              return _json({'message': 'History unavailable'}, 503);
            }
            return _json({
              'items': [
                {
                  'id': 'saved',
                  'role': 'assistant',
                  'content': 'Earlier saved',
                },
              ],
            });
          }
          return _json(_payload(request));
        }),
      );
      await _openChat(tester, api);
      await _send(tester, 'Rejected draft');
      await tester.pumpAndSettle();

      expect(
        find.byWidgetPredicate(
          (widget) =>
              widget is SelectableText && widget.data == 'Rejected draft',
        ),
        findsNothing,
      );
      expect(find.text('Earlier saved'), findsOneWidget);
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        'Rejected draft',
      );
      expect(find.text('Original send failure'), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('history failure after stream completion retains partial output', (
    tester,
  ) async {
    var historyLoads = 0;
    final api = YaojingServerApi(
      client: MockClient.streaming((request, body) async {
        await body.drain<void>();
        if (request.url.path.endsWith('/messages')) {
          if (request.method == 'POST') {
            return http.StreamedResponse(
              Stream.value(
                utf8.encode(
                  'data: {"type":"delta","text":"Complete but unconfirmed"}\n\n',
                ),
              ),
              200,
            );
          }
          historyLoads++;
          if (historyLoads > 1) {
            return _streamJson({'message': 'History unavailable'}, 503);
          }
        }
        return _streamJson(_payload(request));
      }),
    );
    await _openChat(tester, api);
    await _send(tester);
    await tester.pumpAndSettle();

    expect(find.text('Complete but unconfirmed'), findsOneWidget);
    expect(find.text('生成中断 · 未确认保存'), findsOneWidget);
    expect(find.textContaining('History unavailable'), findsOneWidget);
    expect(
      find.byWidgetPredicate(
        (widget) => widget is SelectableText && widget.data == 'Hello',
      ),
      findsNothing,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'newly added settings profile is available when creating a character',
    (tester) async {
      _storedSession();
      var created = false;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/llm-api-profiles')) {
            if (request.method == 'POST') {
              created = true;
              return _json({'id': 'new-profile'});
            }
            return _json({
              'items': created
                  ? [
                      {'id': 'new-profile', 'name': 'Fresh profile'},
                    ]
                  : [],
            });
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('设置').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.add));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextField, '配置名称'),
        'Fresh profile',
      );
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(created, isTrue);
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.person_add_alt_1));
      await tester.pumpAndSettle();

      expect(find.text('新建数字人'), findsOneWidget);
      expect(find.byType(DropdownButtonFormField<String>), findsOneWidget);
      expect(find.text('Fresh profile'), findsOneWidget);
      expect(find.text('所在地'), findsOneWidget);
      expect(find.text('所在地 / 时区'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'character save keeps dialog controllers alive during dismissal',
    (tester) async {
      _storedSession();
      Map<String, dynamic>? saved;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/llm-api-profiles')) {
            return _json({
              'items': [
                {'id': 'profile-1', 'name': 'First profile'},
              ],
            });
          }
          if (request.url.path.endsWith('/characters') &&
              request.method == 'POST') {
            saved = jsonDecode(request.body) as Map<String, dynamic>;
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.person_add_alt_1));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextField, '名称'),
        'New character',
      );
      await tester.enterText(find.widgetWithText(TextField, '所在地'), 'Shanghai');
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();

      expect(saved?['name'], 'New character');
      expect(saved?['location'], 'Shanghai');
      expect(saved?['llmProfileId'], 'profile-1');
      expect(tester.takeException(), isNull);
    },
  );

  for (final succeeds in [true, false]) {
    testWidgets('new conversation lookup after dispose is safe ($succeeds)', (
      tester,
    ) async {
      _storedSession();
      var characterLoads = 0;
      final response = Completer<http.Response>();
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/characters') &&
              ++characterLoads > 1) {
            return response.future;
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.add));
      await tester.pump();
      await tester.pumpWidget(const SizedBox.shrink());
      response.complete(
        succeeds
            ? _json({
                'items': [
                  {'id': 'fairy', 'name': 'Fairy'},
                ],
              })
            : _json({'message': 'Lookup failed'}, 503),
      );
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('in-flight setup status is ignored after server edit', (
    tester,
  ) async {
    final response = Completer<http.Response>();
    final api = YaojingServerApi(client: MockClient((_) => response.future));
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    final server = find.widgetWithText(TextField, '服务器 HTTPS 地址');
    await tester.enterText(server, 'https://first.example');
    await tester.tap(find.text('检查服务器'));
    await tester.pump();
    await tester.enterText(server, 'https://second.example');
    response.complete(http.Response('{"initialized":false}', 200));
    await tester.pumpAndSettle();

    expect(find.text('初始化并登录'), findsNothing);
    expect(find.text('登录'), findsNothing);
    expect(
      tester
          .widget<OutlinedButton>(find.widgetWithText(OutlinedButton, '检查服务器'))
          .onPressed,
      isNotNull,
    );
  });

  testWidgets('editing server invalidates the previous setup status', (
    tester,
  ) async {
    final requests = <Uri>[];
    final api = YaojingServerApi(
      client: MockClient((request) async {
        requests.add(request.url);
        return http.Response(jsonEncode({'initialized': false}), 200);
      }),
    );
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    final server = find.widgetWithText(TextField, '服务器 HTTPS 地址');
    await tester.enterText(server, 'https://first.example');
    await tester.tap(find.text('检查服务器'));
    await tester.pumpAndSettle();
    expect(find.text('初始化并登录'), findsOneWidget);

    await tester.enterText(server, 'https://second.example');
    await tester.pump();

    expect(find.text('初始化并登录'), findsNothing);
    expect(find.text('首次初始化令牌'), findsNothing);
    expect(requests.single.host, 'first.example');
  });
}
