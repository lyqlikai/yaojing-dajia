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

const _groupConversation = {
  'id': 'group-1',
  'title': 'Test group',
  'type': 'group',
  'members': [
    {'id': 'fairy', 'name': 'Fairy'},
    {'id': 'elf', 'name': 'Elf'},
  ],
};

Future<void> _openGroupChat(WidgetTester tester, YaojingServerApi api) async {
  _storedSession();
  await tester.pumpWidget(YaojingDajiaApp(api: api));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Test group'));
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

class _MemoryServer {
  bool memoryEnabled = true;
  bool failLoad = false;
  bool failWrite = false;
  Completer<http.Response>? nextMemoryRead;
  Completer<http.Response>? nextWrite;
  final writes = <Map<String, dynamic>>[];
  final memories = <Map<String, dynamic>>[
    {
      'id': 'memory-1',
      'content': 'Likes tea',
      'scope': 'private',
      'conversationId': null,
      'sourceMessageId': 'message-1',
      'pinned': true,
    },
    {
      'id': 'memory-2',
      'content': 'Shared fact',
      'scope': 'shared',
      'conversationId': null,
      'pinned': false,
    },
    {
      'id': 'memory-3',
      'content': 'Group fact',
      'scope': 'group',
      'conversationId': 'group-1',
      'pinned': false,
    },
  ];
  late final api = YaojingServerApi(client: MockClient(_handle));

  Future<http.Response> _handle(http.Request request) async {
    final path = request.url.path;
    if (request.method != 'GET') {
      writes.add({
        'method': request.method,
        'path': path,
        'body': request.body.isEmpty ? null : jsonDecode(request.body),
      });
      final pending = nextWrite;
      if (pending != null) {
        nextWrite = null;
        return pending.future;
      }
      if (failWrite) return _json({'message': 'Write unavailable'}, 503);
    }
    if (path == '/api/v1/characters') {
      return _json({
        'items': [
          {
            'id': 'fairy',
            'name': 'Fairy',
            'memoryEnabled': memoryEnabled,
            'systemPrompt': 'Character prompt',
          },
        ],
      });
    }
    if (path == '/api/v1/characters/fairy' && request.method == 'PUT') {
      memoryEnabled =
          (jsonDecode(request.body) as Map)['memoryEnabled'] as bool;
      return _json({
        'id': 'fairy',
        'name': 'Fairy',
        'memoryEnabled': memoryEnabled,
      });
    }
    if (path == '/api/v1/conversations') {
      return _json({
        'items': [
          _conversation,
          {
            'id': 'group-1',
            'title': 'Our group',
            'type': 'group',
            'members': [
              {'id': 'fairy', 'name': 'Fairy'},
              {'id': 'elf', 'name': 'Elf'},
            ],
          },
          {
            'id': 'other-group',
            'title': 'Not a member',
            'type': 'group',
            'members': [
              {'id': 'elf', 'name': 'Elf'},
            ],
          },
        ],
      });
    }
    if (path.startsWith('/api/v1/characters/fairy/memories/')) {
      final index = memories.indexWhere(
        (memory) => memory['id'] == path.split('/').last,
      );
      if (request.method == 'PUT') {
        memories[index] = {
          ...memories[index],
          ...jsonDecode(request.body) as Map<String, dynamic>,
        };
        return _json(memories[index]);
      }
      if (request.method == 'DELETE') {
        memories.removeAt(index);
        return _json({'ok': true});
      }
    }
    if (path == '/api/v1/characters/fairy/memories') {
      if (request.method == 'POST') {
        final memory = {
          'id': 'created-${memories.length}',
          ...jsonDecode(request.body) as Map<String, dynamic>,
        };
        memories.add(memory);
        return _json(memory, 201);
      }
      final pending = nextMemoryRead;
      if (pending != null) {
        nextMemoryRead = null;
        return pending.future;
      }
      if (failLoad) return _json({'message': 'Memories unavailable'}, 503);
      return _json({'items': memories});
    }
    return _json(_payload(request));
  }
}

Future<void> _openMemories(WidgetTester tester, _MemoryServer server) async {
  _storedSession();
  await tester.pumpWidget(YaojingDajiaApp(api: server.api));
  await tester.pumpAndSettle();
  await tester.tap(find.text('数字人').last);
  await tester.pumpAndSettle();
  await tester.tap(find.text('Fairy'));
  await tester.pumpAndSettle();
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

  testWidgets(
    'character opens scoped memories without changing bottom navigation',
    (tester) async {
      final server = _MemoryServer();
      await _openMemories(tester, server);

      expect(find.text('Fairy · 记忆'), findsOneWidget);
      expect(find.text('Likes tea'), findsOneWidget);
      expect(find.text('Shared fact'), findsOneWidget);
      expect(find.text('Group fact'), findsOneWidget);
      expect(find.text('私聊 · 全部私聊'), findsOneWidget);
      expect(find.text('共享 · 所有对话'), findsOneWidget);
      expect(find.text('群聊 · Our group'), findsOneWidget);
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
        isTrue,
      );
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(
        tester.widget<NavigationBar>(find.byType(NavigationBar)).destinations,
        hasLength(4),
      );
      expect(tester.takeException(), isNull);
    },
  );

  for (final fails in [false, true]) {
    testWidgets(
      'memoryEnabled changes only after accepted write (failure: $fails)',
      (tester) async {
        final server = _MemoryServer()..failWrite = fails;
        await _openMemories(tester, server);
        await tester.tap(find.byType(SwitchListTile));
        await tester.pumpAndSettle();

        expect(server.writes, [
          {
            'method': 'PUT',
            'path': '/api/v1/characters/fairy',
            'body': {'memoryEnabled': false},
          },
        ]);
        expect(
          tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
          fails,
        );
        expect(find.text('Likes tea'), findsOneWidget);
        if (fails) {
          expect(find.text('Write unavailable'), findsOneWidget);
        } else {
          await tester.pageBack();
          await tester.pumpAndSettle();
          await tester.tap(find.text('Fairy'));
          await tester.pumpAndSettle();
          expect(
            tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
            isFalse,
          );
        }
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets(
    'memory create validates content and preserves draft after failed save',
    (tester) async {
      final server = _MemoryServer();
      await _openMemories(tester, server);
      await tester.tap(find.byTooltip('新增记忆'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(find.text('请输入 1–8000 字的记忆。'), findsOneWidget);
      expect(server.writes, isEmpty);
      await tester.enterText(
        find.widgetWithText(TextFormField, '记忆内容'),
        '  Remember tea  ',
      );
      await tester.tap(find.widgetWithText(SwitchListTile, '置顶'));
      server.failWrite = true;
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(find.text('Write unavailable'), findsOneWidget);
      expect(
        tester
            .widget<TextFormField>(find.byType(TextFormField))
            .controller!
            .text,
        '  Remember tea  ',
      );
      server.failWrite = false;
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();

      expect(server.writes.last, {
        'method': 'POST',
        'path': '/api/v1/characters/fairy/memories',
        'body': {
          'content': 'Remember tea',
          'scope': 'private',
          'conversationId': null,
          'pinned': true,
        },
      });
      expect(find.text('Remember tea'), findsOneWidget);
      expect(find.byType(AlertDialog), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  for (final scope in ['private', 'group', 'shared']) {
    testWidgets(
      'memory scope $scope enforces matching member conversation bindings',
      (tester) async {
        final server = _MemoryServer();
        await _openMemories(tester, server);
        await tester.tap(find.byTooltip('新增记忆'));
        await tester.pumpAndSettle();
        await tester.enterText(
          find.widgetWithText(TextFormField, '记忆内容'),
          'Scoped fact',
        );
        Future<void> selectScope(String label) async {
          await tester.tap(find.byKey(const ValueKey('memory-scope')));
          await tester.pumpAndSettle();
          await tester.tap(find.text(label).last);
          await tester.pumpAndSettle();
        }

        await selectScope(scope == 'private' ? '私聊' : '群聊');
        if (scope != 'private') {
          await tester.ensureVisible(find.text('保存'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('保存'));
          await tester.pumpAndSettle();
          expect(find.text('请选择所属群聊。'), findsOneWidget);
          expect(server.writes, isEmpty);
        }
        await tester.tap(
          find
                  .byKey(const ValueKey('memory-conversation-group'))
                  .evaluate()
                  .isNotEmpty
              ? find.byKey(const ValueKey('memory-conversation-group'))
              : find.byKey(const ValueKey('memory-conversation-private')),
        );
        await tester.pumpAndSettle();
        expect(find.text('Not a member'), findsNothing);
        expect(
          find.text(scope == 'private' ? 'Our group' : 'Test conversation'),
          findsNothing,
        );
        await tester.tap(
          find
              .text(scope == 'private' ? 'Test conversation' : 'Our group')
              .last,
        );
        await tester.pumpAndSettle();
        if (scope == 'shared') {
          await selectScope('共享');
          expect(
            find.byKey(const ValueKey('memory-conversation-shared')),
            findsNothing,
          );
          expect(find.text('共享记忆会用于该数字人的所有对话。'), findsOneWidget);
        }
        await tester.ensureVisible(find.text('保存'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('保存'));
        await tester.pumpAndSettle();
        expect(server.writes.single['body'], {
          'content': 'Scoped fact',
          'scope': scope,
          'conversationId': scope == 'shared'
              ? null
              : scope == 'private'
              ? 'chat-1'
              : 'group-1',
          'pinned': false,
        });
        expect(find.text('Scoped fact'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }

  for (final changeScope in [false, true]) {
    testWidgets(
      'memory update preserves provenance unless scope changes ($changeScope)',
      (tester) async {
        final server = _MemoryServer();
        await _openMemories(tester, server);
        await tester.tap(find.text('Likes tea'));
        await tester.pumpAndSettle();
        expect(find.text('编辑记忆'), findsOneWidget);
        expect(
          tester
              .widget<TextFormField>(find.byType(TextFormField))
              .controller!
              .text,
          'Likes tea',
        );
        expect(
          tester
              .widget<SwitchListTile>(find.widgetWithText(SwitchListTile, '置顶'))
              .value,
          isTrue,
        );
        await tester.enterText(find.byType(TextFormField), 'Updated fact');
        if (changeScope) {
          await tester.tap(find.byKey(const ValueKey('memory-scope')));
          await tester.pumpAndSettle();
          await tester.tap(find.text('共享').last);
          await tester.pumpAndSettle();
        }
        await tester.ensureVisible(find.text('保存'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('保存'));
        await tester.pumpAndSettle();
        expect(server.writes.single, {
          'method': 'PUT',
          'path': '/api/v1/characters/fairy/memories/memory-1',
          'body': {
            'content': 'Updated fact',
            'scope': changeScope ? 'shared' : 'private',
            'conversationId': null,
            'pinned': true,
            if (changeScope) 'sourceMessageId': null,
          },
        });
        expect(find.text('Updated fact'), findsOneWidget);
        expect(find.text('Likes tea'), findsNothing);
        expect(
          server.memories.first['sourceMessageId'],
          changeScope ? isNull : 'message-1',
        );
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('memory pin writes only pin state and retains state on failure', (
    tester,
  ) async {
    final server = _MemoryServer()..failWrite = true;
    await _openMemories(tester, server);
    final tile = find.ancestor(
      of: find.text('Likes tea'),
      matching: find.byType(ListTile),
    );
    await tester.tap(
      find.descendant(of: tile, matching: find.byTooltip('取消置顶')),
    );
    await tester.pumpAndSettle();
    expect(find.text('Write unavailable'), findsOneWidget);
    expect(
      find.descendant(of: tile, matching: find.byTooltip('取消置顶')),
      findsOneWidget,
    );
    server.failWrite = false;
    await tester.tap(
      find.descendant(of: tile, matching: find.byTooltip('取消置顶')),
    );
    await tester.pumpAndSettle();
    expect(server.writes.last, {
      'method': 'PUT',
      'path': '/api/v1/characters/fairy/memories/memory-1',
      'body': {'pinned': false},
    });
    expect(
      find.descendant(of: tile, matching: find.byTooltip('置顶')),
      findsOneWidget,
    );
    await tester.tap(find.descendant(of: tile, matching: find.byTooltip('置顶')));
    await tester.pumpAndSettle();
    expect(server.writes.last['body'], {'pinned': true});
    expect(
      find.descendant(of: tile, matching: find.byTooltip('取消置顶')),
      findsOneWidget,
    );
    expect(server.memories.first['sourceMessageId'], 'message-1');
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'memory deletion requires confirmation and retains item on failure',
    (tester) async {
      final server = _MemoryServer();
      await _openMemories(tester, server);
      final tile = find.ancestor(
        of: find.text('Shared fact'),
        matching: find.byType(ListTile),
      );
      Future<void> requestDelete() async {
        await tester.tap(
          find.descendant(of: tile, matching: find.byTooltip('删除记忆')),
        );
        await tester.pumpAndSettle();
        expect(find.text('删除这条记忆？'), findsOneWidget);
      }

      await requestDelete();
      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      expect(server.writes, isEmpty);
      server.failWrite = true;
      await requestDelete();
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      expect(find.text('Write unavailable'), findsOneWidget);
      expect(find.text('Shared fact'), findsOneWidget);
      server.failWrite = false;
      await requestDelete();
      await tester.tap(find.text('删除'));
      await tester.pumpAndSettle();
      expect(server.writes.last, {
        'method': 'DELETE',
        'path': '/api/v1/characters/fairy/memories/memory-2',
        'body': null,
      });
      expect(find.text('Shared fact'), findsNothing);
      expect(find.text('Likes tea'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('stale memory refresh cannot undo a completed pin write', (
    tester,
  ) async {
    final server = _MemoryServer();
    await _openMemories(tester, server);
    final stale = Completer<http.Response>();
    server.nextMemoryRead = stale;
    final oldMemories = jsonDecode(jsonEncode(server.memories));
    await tester.tap(find.byTooltip('刷新记忆'));
    await tester.pump();
    await tester.tap(find.byTooltip('取消置顶'));
    await tester.pumpAndSettle();
    stale.complete(_json({'items': oldMemories}));
    await tester.pumpAndSettle();
    final tile = find.ancestor(
      of: find.text('Likes tea'),
      matching: find.byType(ListTile),
    );
    expect(
      find.descendant(of: tile, matching: find.byTooltip('置顶')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'memory switch stays disabled until initial memory load completes',
    (tester) async {
      final pending = Completer<http.Response>();
      final server = _MemoryServer()..nextMemoryRead = pending;
      _storedSession();
      await tester.pumpWidget(YaojingDajiaApp(api: server.api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fairy'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).onChanged,
        isNull,
      );
      expect(server.writes, isEmpty);
      pending.complete(_json({'items': server.memories}));
      await tester.pumpAndSettle();
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).onChanged,
        isNotNull,
      );
      expect(find.text('Likes tea'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'failed memory load is not shown as an empty collection and can retry',
    (tester) async {
      final server = _MemoryServer()..failLoad = true;
      await _openMemories(tester, server);
      expect(find.text('Memories unavailable'), findsOneWidget);
      expect(find.text('暂无记忆。'), findsNothing);
      server.failLoad = false;
      await tester.tap(find.text('重试'));
      await tester.pumpAndSettle();
      expect(find.text('Likes tea'), findsOneWidget);
      expect(find.text('Memories unavailable'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'character memory page preserves access to the character prompt',
    (tester) async {
      await _openMemories(tester, _MemoryServer());
      await tester.tap(find.text('人设提示词'));
      await tester.pumpAndSettle();
      expect(find.text('Character prompt'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'late memory save during dialog dismissal never pops the character page',
    (tester) async {
      final server = _MemoryServer();
      await _openMemories(tester, server);
      await tester.tap(find.byTooltip('新增记忆'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), 'Delayed save');
      final pending = Completer<http.Response>();
      server.nextWrite = pending;
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pump();
      await tester.binding.handlePopRoute();
      await tester.pump(const Duration(milliseconds: 20));
      pending.complete(_json({'id': 'saved'}));
      await tester.pumpAndSettle();
      expect(find.text('Fairy · 记忆'), findsOneWidget);
      expect(find.byType(AlertDialog), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'late voice save during page dismissal never pops character details',
    (tester) async {
      final server = _MemoryServer();
      await _openMemories(tester, server);
      await tester.tap(find.text('语音语言与音色'));
      await tester.pumpAndSettle();
      final pending = Completer<http.Response>();
      server.nextWrite = pending;
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pump();
      await tester.binding.handlePopRoute();
      await tester.pump(const Duration(milliseconds: 20));
      pending.complete(_json({}));
      await tester.pumpAndSettle();
      expect(find.text('Fairy · 记忆'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'multi-character group creation lists the group and sends as selected speaker',
    (tester) async {
      _storedSession();
      final members = [
        {'id': 'fairy', 'name': 'Fairy'},
        {'id': 'elf', 'name': 'Elf'},
      ];
      Map<String, dynamic>? created;
      Map<String, dynamic>? createBody;
      Map<String, dynamic>? jobBody;
      var history = <Map<String, dynamic>>[];
      final api = YaojingServerApi(
        client: MockClient.streaming((request, _) async {
          final path = request.url.path;
          if (path == '/api/v1/characters') {
            return _streamJson({'items': members});
          }
          if (path == '/api/v1/conversations') {
            if (request.method == 'POST') {
              createBody =
                  jsonDecode((request as http.Request).body)
                      as Map<String, dynamic>;
              created = {
                'id': 'group-1',
                'type': 'group',
                'title': 'Our new group',
                'members': members,
              };
              return _streamJson(created!);
            }
            return _streamJson({
              'items': [if (created != null) created!],
            });
          }
          if (path == '/api/v1/conversations/group-1/jobs' &&
              request.method == 'POST') {
            jobBody =
                jsonDecode((request as http.Request).body)
                    as Map<String, dynamic>;
            history = [
              {'role': 'user', 'content': 'Hello group'},
              {
                'role': 'assistant',
                'content': 'Elf reply',
                'characterName': 'Elf',
              },
            ];
            return _streamJson({'jobId': 'group-job', 'status': 'queued'}, 202);
          }
          if (path == '/api/v1/jobs/group-job/events') {
            return _streamJson({
              'items': [
                {'cursor': 1, 'type': 'member.running', 'characterId': 'elf'},
                {
                  'cursor': 2,
                  'type': 'delta',
                  'characterId': 'elf',
                  'text': 'Elf reply',
                },
                {'cursor': 3, 'type': 'job.succeeded'},
              ],
              'nextCursor': 3,
              'status': 'succeeded',
            });
          }
          if (path == '/api/v1/conversations/group-1/messages') {
            return _streamJson({'items': history});
          }
          return _streamJson(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(FloatingActionButton));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(CheckboxListTile, 'Fairy'));
      await tester.tap(find.widgetWithText(CheckboxListTile, 'Elf'));
      await tester.pumpAndSettle();
      expect(find.text('创建群聊（2）'), findsOneWidget);
      await tester.tap(find.text('创建群聊（2）'));
      await tester.pumpAndSettle();
      expect(createBody, {
        'type': 'group',
        'characterIds': ['fairy', 'elf'],
      });
      expect(find.text('Our new group'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('group-speaker')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Elf').last);
      await tester.pumpAndSettle();
      await _send(tester, 'Hello group');
      await tester.pumpAndSettle();
      expect(jobBody, {
        'content': 'Hello group',
        'mode': 'manual',
        'speakerIds': ['elf'],
      });
      expect(
        find.byWidgetPredicate(
          (widget) => widget is SelectableText && widget.data == 'Elf reply',
        ),
        findsOneWidget,
      );
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('Our new group'), findsOneWidget);
      expect(find.text('Fairy、Elf'), findsOneWidget);
      expect(find.byIcon(Icons.groups), findsOneWidget);
      await tester.tap(find.text('Our new group'));
      await tester.pumpAndSettle();
      expect(find.text('本轮发言角色'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('natural group mode runs a durable job and reloads its reply', (
    tester,
  ) async {
    Map<String, dynamic>? jobBody;
    String? idempotencyKey;
    var historyReads = 0;
    final api = YaojingServerApi(
      client: MockClient((request) async {
        final path = request.url.path;
        if (path == '/api/v1/conversations') {
          return _json({
            'items': [_groupConversation],
          });
        }
        if (path == '/api/v1/conversations/group-1/messages') {
          historyReads++;
          return _json({
            'items': historyReads == 1
                ? <Map<String, dynamic>>[]
                : [
                    {'role': 'user', 'content': 'Say hello'},
                    {
                      'role': 'assistant',
                      'content': 'Natural reply',
                      'characterId': 'fairy',
                      'characterName': 'Fairy',
                    },
                  ],
          });
        }
        if (path == '/api/v1/conversations/group-1/jobs') {
          jobBody = jsonDecode(request.body) as Map<String, dynamic>;
          idempotencyKey = request.headers['idempotency-key'];
          return _json({'jobId': 'job-1', 'status': 'queued'}, 202);
        }
        if (path == '/api/v1/jobs/job-1/events') {
          return _json({
            'items': [
              {'cursor': 1, 'type': 'member.running', 'characterId': 'fairy'},
              {
                'cursor': 2,
                'type': 'delta',
                'characterId': 'fairy',
                'text': 'Natural reply',
              },
              {'cursor': 3, 'type': 'job.succeeded'},
            ],
            'nextCursor': 3,
            'status': 'succeeded',
          });
        }
        return _json(_payload(request));
      }),
    );
    await _openGroupChat(tester, api);

    await tester.tap(find.byKey(const ValueKey('group-mode')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('自动接龙（自然选择）'));
    await tester.pumpAndSettle();
    await _send(tester, 'Say hello');
    await tester.pumpAndSettle();

    expect(jobBody, {'content': 'Say hello', 'mode': 'natural'});
    expect(idempotencyKey, isNotEmpty);
    expect(historyReads, 2);
    expect(find.text('Natural reply'), findsOneWidget);
    expect(tester.takeException(), isNull);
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
    await tester.tap(find.text('账户与关于'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('退出登录'), 250);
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
    'chat image generation submits an idempotent task and previews private result',
    (tester) async {
      String? idempotencyKey;
      Map<String, dynamic>? imageInput;
      bool published = false;
      const imageUrl = '/api/v1/media/22222222-2222-4222-8222-222222222222';
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path == '/api/v1/conversations/chat-1/images') {
            expect(jsonDecode(request.body), {'taskId': 'image-task'});
            published = true;
            return _json({'id': 'photo'}, 201);
          }
          if (request.url.path.endsWith('/messages')) {
            return _json({
              'items': published
                  ? [
                      {
                        'id': 'photo',
                        'role': 'assistant',
                        'characterId': 'fairy',
                        'content': 'a small fox',
                        'mediaUrl': imageUrl,
                      },
                    ]
                  : [],
            });
          }
          if (request.url.path.endsWith('/media-tasks/images')) {
            idempotencyKey = request.headers['idempotency-key'];
            imageInput = jsonDecode(request.body) as Map<String, dynamic>;
            return _json({
              'id': 'image-task',
              'status': 'succeeded',
              'mediaUrl': imageUrl,
            }, 202);
          }
          if (request.url.path == imageUrl) {
            return http.Response.bytes(
              [137, 80, 78, 71],
              200,
              headers: {'content-type': 'image/png'},
            );
          }
          return _json(_payload(request));
        }),
      );
      await _openChat(tester, api);
      await tester.tap(find.byTooltip('生成图片'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      await tester.enterText(find.byType(TextField).last, 'a small fox');
      await tester.pump();
      await tester.tap(find.text('生成'));
      await tester.pumpAndSettle();

      expect(idempotencyKey, isNotEmpty);
      expect(imageInput, {'prompt': 'a small fox', 'characterId': 'fairy'});
      expect(find.byType(Image), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('assistant replies can be read with the configured voice', (
    tester,
  ) async {
    Map<String, dynamic>? ttsInput;
    String? idempotencyKey;
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/media-tasks/tts')) {
          ttsInput = jsonDecode(request.body) as Map<String, dynamic>;
          idempotencyKey = request.headers['idempotency-key'];
          return _json({
            'id': 'tts-task',
            'status': 'succeeded',
            'mediaUrl': '/api/v1/media/audio-1',
          }, 202);
        }
        if (request.url.path.endsWith('/media/audio-1')) {
          return http.Response.bytes(
            [82, 73, 70, 70],
            200,
            headers: {'content-type': 'audio/wav'},
          );
        }
        if (request.url.path.endsWith('/messages')) {
          return _json({
            'items': [
              {
                'id': 'reply-1',
                'role': 'assistant',
                'content': 'Hello there',
                'characterId': 'fairy',
              },
            ],
          });
        }
        return _json(_payload(request));
      }),
    );
    await _openChat(tester, api);
    await tester.tap(find.byTooltip('朗读'));
    await tester.pumpAndSettle();

    expect(idempotencyKey, isNotEmpty);
    expect(ttsInput, {'text': 'Hello there', 'characterId': 'fairy'});
    expect(tester.takeException(), isNull);
  });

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

  testWidgets('media provider credentials can be configured from settings', (
    tester,
  ) async {
    _storedSession();
    Map<String, dynamic>? savedConfig;
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path.contains('/media-configs')) {
          if (request.method == 'PUT') {
            savedConfig = jsonDecode(request.body) as Map<String, dynamic>;
            return _json({'provider': 'latent', 'hasApiKey': true});
          }
          return _json({
            'items': [
              {
                'provider': 'latent',
                'baseUrl': 'https://latent.moe',
                'hasApiKey': false,
              },
              {
                'provider': 'mimo',
                'baseUrl': 'https://api.xiaomimimo.com/v1',
                'model': 'mimo-v2.5-tts',
                'voice': 'mimo_default',
                'format': 'wav',
                'description': '',
                'hasApiKey': false,
              },
            ],
          });
        }
        return _json(_payload(request));
      }),
    );
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('设置').last);
    await tester.pumpAndSettle();

    await tester.tap(find.text('媒体服务配置'));
    await tester.pumpAndSettle();
    expect(find.text('媒体服务配置'), findsOneWidget);
    final latent = find.ancestor(
      of: find.text('图片生成 · Latent'),
      matching: find.byType(Card),
    );
    final url = find.descendant(
      of: latent,
      matching: find.widgetWithText(TextField, 'Base URL'),
    );
    final key = find.descendant(
      of: latent,
      matching: find.widgetWithText(TextField, 'API Key'),
    );
    await tester.ensureVisible(url);
    await tester.enterText(url, 'https://latent.moe');
    await tester.ensureVisible(key);
    await tester.enterText(key, 'test-latent-key');
    await tester.pumpAndSettle();
    final save = find.descendant(of: latent, matching: find.text('保存媒体配置'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();

    expect(savedConfig, {
      'baseUrl': 'https://latent.moe',
      'apiKey': 'test-latent-key',
    });
    expect(find.text('test-latent-key'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'new character has all five independent voice controls and saves them atomically',
    (tester) async {
      _storedSession();
      Map<String, dynamic>? created;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path == '/api/v1/characters' &&
              request.method == 'POST') {
            created = jsonDecode(request.body) as Map<String, dynamic>;
            return _json({'id': 'new-fairy', ...created!});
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
      expect(
        find.widgetWithText(DropdownButtonFormField<String>, '语音模型'),
        findsOneWidget,
      );
      expect(
        find.widgetWithText(DropdownButtonFormField<String>, '预设音色'),
        findsOneWidget,
      );
      expect(
        find.widgetWithText(DropdownButtonFormField<String>, 'TTS 语言'),
        findsOneWidget,
      );
      expect(
        find.widgetWithText(DropdownButtonFormField<String>, '音频格式'),
        findsOneWidget,
      );
      await tester.enterText(
        find.widgetWithText(TextFormField, '名称'),
        'New fairy',
      );
      await tester.ensureVisible(find.widgetWithText(TextField, '声音描述'));
      await tester.enterText(
        find.widgetWithText(TextField, '声音描述'),
        'Only this fairy',
      );
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(created?['voice'], {
        'model': 'mimo-v2.5-tts',
        'voice': 'mimo_default',
        'language': 'Chinese',
        'format': 'wav',
        'description': 'Only this fairy',
      });
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('character creation retains draft on backend save failure', (
    tester,
  ) async {
    final server = _MemoryServer()..failWrite = true;
    _storedSession();
    await tester.pumpWidget(YaojingDajiaApp(api: server.api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('数字人').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.person_add_alt_1));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.widgetWithText(TextFormField, '名称'),
      'Recovery fairy',
    );
    await tester.ensureVisible(find.text('保存'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();
    expect(find.text('新建数字人'), findsOneWidget);
    expect(find.text('Recovery fairy'), findsOneWidget);
    expect(find.textContaining('Write unavailable'), findsOneWidget);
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
      await tester.tap(find.text('新增 LLM API'));
      await tester.pumpAndSettle();
      Future<void> fill(String label, String value) async {
        final field = find.widgetWithText(TextField, label);
        await tester.ensureVisible(field);
        await tester.enterText(field, value);
      }

      await fill('配置名称', 'Fresh profile');
      expect(find.byType(AlertDialog), findsNothing);
      await fill('Base URL', 'https://api.example.com/v1');
      await fill('API Key', 'test-key');
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('保存 API 配置'));
      await tester.tap(find.text('保存 API 配置'));
      await tester.pumpAndSettle();
      expect(created, isTrue);
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(Icons.person_add_alt_1));
      await tester.pumpAndSettle();

      expect(find.text('新建数字人'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('character-llm-profile')),
        findsOneWidget,
      );
      expect(find.text('Fresh profile'), findsOneWidget);
      expect(find.text('所在地'), findsOneWidget);
      expect(find.text('所在地 / 时区'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'new character creation opens a full page with clear sections and cancel action',
    (tester) async {
      _storedSession();
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/llm-api-profiles')) {
            return _json({
              'items': [
                {'id': 'profile-1', 'name': 'Optional profile'},
              ],
            });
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

      expect(find.text('新建数字人'), findsOneWidget);
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('基本信息'), findsOneWidget);
      expect(find.text('个性设定'), findsOneWidget);
      expect(find.text('模型配置（选填）'), findsOneWidget);
      expect(find.text('必填'), findsOneWidget);
      expect(find.text('LLM API 配置'), findsOneWidget);
      expect(find.text('保存'), findsOneWidget);
      expect(find.text('取消'), findsOneWidget);

      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      expect(find.text('数字人').last, findsOneWidget);
      expect(find.text('基本信息'), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'new character page validates required name on a narrow view and saves without a model',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      _storedSession();
      Map<String, dynamic>? saved;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path == '/api/v1/characters' &&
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

      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(find.text('请为数字人填写名称。'), findsOneWidget);
      expect(find.text('模型配置（选填）'), findsOneWidget);
      expect(find.textContaining('目前没有可用配置'), findsOneWidget);
      expect(saved, isNull);

      await tester.enterText(
        find.widgetWithText(TextField, '名称'),
        'Narrow fairy',
      );
      tester.testTextInput.hide();
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();

      expect(saved?['name'], 'Narrow fairy');
      expect(saved?['llmProfileId'], isNull);
      expect(saved?['contextLimit'], 128000);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('LLM profile can be left unlinked when profiles are available', (
    tester,
  ) async {
    _storedSession();
    Map<String, dynamic>? saved;
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/llm-api-profiles')) {
          return _json({
            'items': [
              {'id': 'profile-1', 'name': 'Optional profile'},
            ],
          });
        }
        if (request.url.path == '/api/v1/characters' &&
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

    await tester.drag(find.byType(ListView).last, const Offset(0, -350));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('character-llm-profile')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('暂不关联'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.widgetWithText(TextField, '名称'),
      'No-model fairy',
    );
    await tester.ensureVisible(find.text('保存'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();

    expect(saved?['name'], 'No-model fairy');
    expect(saved?['llmProfileId'], isNull);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'character save preserves entered values while the creation route dismisses',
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
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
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

  testWidgets('character can be saved before configuring an LLM', (
    tester,
  ) async {
    _storedSession();
    Map<String, dynamic>? saved;
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path == '/api/v1/characters' &&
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
    expect(find.text('新建数字人'), findsOneWidget);
    await tester.enterText(find.widgetWithText(TextField, '名称'), 'Draft fairy');
    await tester.ensureVisible(find.text('保存'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();
    expect(saved?['name'], 'Draft fairy');
    expect(saved?['llmProfileId'], isNull);
  });

  testWidgets(
    'LLM profile model chooser fetches models and updates default selection',
    (tester) async {
      _storedSession();
      final savedProfile = {
        'id': 'profile-1',
        'name': 'Primary',
        'baseUrl': 'https://api.example.com/v1',
        'defaultModel': 'old',
        'hasApiKey': true,
      };
      final requests = <http.Request>[];
      final api = YaojingServerApi(
        client: MockClient((request) async {
          requests.add(request);
          if (request.url.path == '/api/v1/llm-api-profiles' &&
              request.method == 'GET') {
            return _json({
              'items': [savedProfile],
            });
          }
          if (request.url.path.endsWith('/models')) {
            return _json({
              'items': [
                {'id': 'new-model'},
              ],
            });
          }
          if (request.url.path == '/api/v1/llm-api-profiles/profile-1' &&
              request.method == 'PUT') {
            return _json({
              ...savedProfile,
              'defaultModel': (jsonDecode(request.body) as Map)['defaultModel'],
            });
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('设置').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text(savedProfile['name'] as String));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('获取模型列表'));
      await tester.tap(find.text('获取模型列表'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      await tester.ensureVisible(find.text('new-model'));
      await tester.tap(find.text('new-model'));
      await tester.pumpAndSettle();
      expect(find.text('启用优先级系统提示词'), findsOneWidget);
      await tester.ensureVisible(find.text('设为默认模型'));
      await tester.tap(find.text('设为默认模型'));
      await tester.pumpAndSettle();
      expect(
        requests.any((request) => request.url.path.endsWith('/models')),
        isTrue,
      );
      final update = requests.lastWhere((request) => request.method == 'PUT');
      expect((jsonDecode(update.body) as Map)['defaultModel'], 'new-model');
    },
  );

  testWidgets('statistics are centered and include each digital human', (
    tester,
  ) async {
    _storedSession();
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path == '/api/v1/characters') {
          return _json({
            'items': [
              {'id': 'fairy', 'name': 'Fairy'},
            ],
          });
        }
        if (request.url.path == '/api/v1/stats') {
          return _json(
            request.url.queryParameters.containsKey('characterId')
                ? {
                    'dialogueRounds': 7,
                    'imageRequests': 2,
                    'totalTokens': 99,
                    'apiRequests': 9,
                    'daily': [],
                  }
                : {
                    'dialogueRounds': 12,
                    'imageRequests': 3,
                    'totalTokens': 120,
                    'apiRequests': 14,
                    'daily': [],
                  },
          );
        }
        return _json(_payload(request));
      }),
    );
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('统计').last);
    await tester.pumpAndSettle();
    expect(find.text('Fairy'), findsOneWidget);
    expect(find.text('99'), findsOneWidget);
    final totalStat = tester.widget<Column>(
      find.ancestor(of: find.text('12'), matching: find.byType(Column)).first,
    );
    expect(totalStat.crossAxisAlignment, CrossAxisAlignment.center);
    final wraps = tester.widgetList<Wrap>(find.byType(Wrap));
    expect(wraps.any((wrap) => wrap.alignment == WrapAlignment.center), isTrue);
  });

  testWidgets('main modules expose polished section headers', (tester) async {
    _storedSession();
    final api = YaojingServerApi(
      client: MockClient((request) async => _json(_payload(request))),
    );
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    expect(find.text('最近对话'), findsOneWidget);

    await tester.tap(find.text('数字人').last);
    await tester.pumpAndSettle();
    expect(find.text('角色空间'), findsOneWidget);

    await tester.tap(find.text('统计').last);
    await tester.pumpAndSettle();
    expect(find.text('使用概览'), findsOneWidget);

    await tester.tap(find.text('设置').last);
    await tester.pumpAndSettle();
    expect(find.text('服务与设置'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'per-character voice dialog saves TTS language and voice to character settings',
    (tester) async {
      _storedSession();
      Map<String, dynamic>? savedVoice;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path == '/api/v1/characters') {
            return _json({
              'items': [
                {'id': 'fairy', 'name': 'Fairy', 'memoryEnabled': true},
              ],
            });
          }
          if (request.url.path == '/api/v1/llm-api-profiles') {
            return _json({'items': []});
          }
          if (request.url.path == '/api/v1/characters/fairy/memories') {
            return _json({'items': []});
          }
          if (request.url.path == '/api/v1/conversations') {
            return _json({
              'items': [_conversation],
            });
          }
          if (request.url.path == '/api/v1/characters/fairy/voice' &&
              request.method == 'GET') {
            return _json({});
          }
          if (request.url.path == '/api/v1/characters/fairy/voice' &&
              request.method == 'PUT') {
            savedVoice = jsonDecode(request.body) as Map<String, dynamic>;
            return _json(savedVoice!);
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fairy'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('语音语言与音色'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      expect(find.text('Fairy · 语音设置'), findsOneWidget);
      expect(find.widgetWithText(AppBar, 'Fairy · 记忆'), findsOneWidget);
      expect(
        find.text('此角色独立保存模型、音色、语言、格式和声音描述；服务地址与密钥在媒体服务中统一配置。'),
        findsOneWidget,
      );
      await tester.tap(find.text('Chinese'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('English').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('mimo_default'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Mia').last);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(savedVoice?['language'], 'English');
      expect(savedVoice?['voice'], 'Mia');
      expect(savedVoice?['model'], 'mimo-v2.5-tts');
      expect(savedVoice?['format'], 'wav');
      expect(savedVoice?['description'], '');
    },
  );

  testWidgets(
    'stored character voice retains every field and failed save keeps the draft',
    (tester) async {
      _storedSession();
      var failLoad = true;
      Map<String, dynamic>? sent;
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path == '/api/v1/characters') {
            return _json({
              'items': [
                {'id': 'fairy', 'name': 'Fairy', 'memoryEnabled': true},
              ],
            });
          }
          if (request.url.path == '/api/v1/characters/fairy/voice') {
            if (request.method == 'GET') {
              return failLoad
                  ? _json({'message': 'Voice read unavailable'}, 503)
                  : _json({
                      'model': 'mimo-v2.5-tts-voicedesign',
                      'language': 'Japanese',
                      'format': 'mp3',
                      'description': 'Stored design',
                    });
            }
            sent = jsonDecode(request.body) as Map<String, dynamic>;
            return _json({'message': 'Voice write unavailable'}, 503);
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fairy'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('语音语言与音色'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Voice read unavailable'), findsOneWidget);
      expect(find.widgetWithText(AppBar, 'Fairy · 语音设置'), findsNothing);
      expect(sent, isNull);
      failLoad = false;
      await tester.tap(find.text('语音语言与音色'));
      await tester.pumpAndSettle();
      expect(find.text('Japanese'), findsOneWidget);
      expect(find.text('mp3'), findsOneWidget);
      expect(find.text('Stored design'), findsOneWidget);
      expect(find.text('预设音色'), findsNothing);
      await tester.enterText(find.byType(TextField).last, 'Edited design');
      await tester.ensureVisible(find.text('保存'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Voice write unavailable'), findsOneWidget);
      expect(find.text('Edited design'), findsOneWidget);
      expect(sent, {
        'model': 'mimo-v2.5-tts-voicedesign',
        'language': 'Japanese',
        'format': 'mp3',
        'description': 'Edited design',
      });
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'a saved unconfigured digital human can be linked to a profile later',
    (tester) async {
      _storedSession();
      Map<String, dynamic>? savedCharacter;
      final profile = {'id': 'profile-1', 'name': 'Primary'};
      final api = YaojingServerApi(
        client: MockClient((request) async {
          if (request.url.path == '/api/v1/characters' &&
              request.method == 'GET') {
            return _json({
              'items': [
                {
                  'id': 'fairy',
                  'name': 'Fairy',
                  'memoryEnabled': true,
                  'llmProfileId': null,
                },
              ],
            });
          }
          if (request.url.path == '/api/v1/llm-api-profiles') {
            return _json({
              'items': [profile],
            });
          }
          if (request.url.path == '/api/v1/characters/fairy/memories') {
            return _json({'items': []});
          }
          if (request.url.path == '/api/v1/conversations') {
            return _json({
              'items': [_conversation],
            });
          }
          if (request.url.path == '/api/v1/characters/fairy' &&
              request.method == 'PUT') {
            savedCharacter = jsonDecode(request.body) as Map<String, dynamic>;
            return _json({
              'id': 'fairy',
              'name': 'Fairy',
              'llmProfileId': savedCharacter!['llmProfileId'],
            });
          }
          return _json(_payload(request));
        }),
      );
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fairy'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('LLM API 配置'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('关联'));
      await tester.pumpAndSettle();
      expect(savedCharacter?['llmProfileId'], 'profile-1');
    },
  );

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
