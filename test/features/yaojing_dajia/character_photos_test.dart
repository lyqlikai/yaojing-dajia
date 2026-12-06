import 'dart:async';
import 'dart:convert';
import 'package:Kelivo/features/yaojing_dajia/character_media.dart';
import 'package:Kelivo/features/yaojing_dajia/client_app.dart';
import 'package:Kelivo/features/yaojing_dajia/server_api.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image_picker_platform_interface/image_picker_platform_interface.dart';
import 'package:shared_preferences/shared_preferences.dart';

const avatarPath =
    '/api/v1/character-avatars/11111111-1111-4111-8111-111111111111';
final png = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
);

class Picker extends ImagePickerPlatform {
  bool cancel = false;
  @override
  Future<XFile?> getImageFromSource({
    required ImageSource source,
    ImagePickerOptions options = const ImagePickerOptions(),
  }) async => cancel
      ? null
      : XFile.fromData(png, name: 'avatar.png', mimeType: 'image/png');
}

http.Response json(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json'},
);
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Picker picker;
  setUp(() {
    picker = Picker();
    ImagePickerPlatform.instance = picker;
    SharedPreferences.setMockInitialValues({
      'yaojing.server_url': 'https://test.example',
    });
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
          (call) async => call.method == 'read' ? 'test-token' : null,
        );
  });
  testWidgets(
    'generated chat image is published once with task attribution and survives reentry',
    (tester) async {
      var published = false;
      var failPublish = true;
      var generationCount = 0;
      const imagePath = '/api/v1/media/22222222-2222-4222-8222-222222222222';
      final api = YaojingServerApi(
        client: MockClient((r) async {
          if (r.url.path == '/api/v1/conversations') {
            return json({
              'items': [
                {
                  'id': 'chat',
                  'title': 'Chat',
                  'type': 'group',
                  'members': [
                    {'id': 'fairy', 'name': 'Fairy'},
                    {'id': 'elf', 'name': 'Elf'},
                  ],
                },
              ],
            });
          }
          if (r.url.path.endsWith('/media-tasks/images')) {
            generationCount++;
            expect(jsonDecode(r.body)['characterId'], 'fairy');
            return json({
              'id': 'task',
              'characterId': 'fairy',
              'status': 'succeeded',
              'mediaUrl': imagePath,
            });
          }
          if (r.url.path.endsWith('/images') && r.method == 'POST') {
            expect(jsonDecode(r.body), {'taskId': 'task'});
            if (failPublish) {
              return json({'message': 'Publish unavailable'}, 503);
            }
            published = true;
            return json({'id': 'photo'}, 201);
          }
          if (r.url.path.endsWith('/messages')) {
            return json({
              'items': published
                  ? [
                      {
                        'id': 'photo',
                        'role': 'assistant',
                        'characterId': 'fairy',
                        'characterName': 'Fairy',
                        'mediaUrl': imagePath,
                        'content': 'a fairy',
                      },
                    ]
                  : [],
            });
          }
          if (r.url.path == imagePath) return http.Response.bytes(png, 200);
          return json({'items': []});
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Chat'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('生成图片'));
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsNothing);
      await tester.enterText(find.byType(TextField).last, 'a fairy');
      await tester.pump();
      await tester.tap(find.text('生成'));
      await tester.pumpAndSettle();
      expect(find.text('Publish unavailable'), findsOneWidget);
      expect(find.text('a fairy'), findsOneWidget);
      failPublish = false;
      await tester.tap(find.text('生成'));
      await tester.pumpAndSettle();
      expect(generationCount, 1);
      expect(published, isTrue);
      expect(find.byType(Image), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('Chat'));
      await tester.pumpAndSettle();
      expect(find.byType(Image), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'detail album loads, retries, paginates, previews and handles empty data',
    (tester) async {
      var fail = true;
      var empty = false;
      Completer<http.Response>? pending;
      final requests = <String>[];
      const imagePath = '/api/v1/media/22222222-2222-4222-8222-222222222222';
      final api = YaojingServerApi(
        client: MockClient((r) async {
          requests.add(r.url.toString());
          if (r.url.path == '/api/v1/characters') {
            return json({
              'items': [
                {'id': 'fairy', 'name': 'Fairy'},
              ],
            });
          }
          if (r.url.path.endsWith('/album')) {
            if (pending != null) {
              final p = pending!;
              pending = null;
              return p.future;
            }
            if (fail) return json({'message': 'Album unavailable'}, 503);
            return json({
              'items': empty
                  ? []
                  : [
                      {
                        'assetId': r.url.queryParameters.containsKey('cursor')
                            ? 'second'
                            : 'first',
                        'mediaUrl': imagePath,
                      },
                    ],
              'nextCursor': empty || r.url.queryParameters.containsKey('cursor')
                  ? null
                  : 'next-page',
            });
          }
          if (r.url.path == imagePath) return http.Response.bytes(png, 200);
          return json({'items': []});
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fairy'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('相册'));
      await tester.pumpAndSettle();
      expect(find.text('Album unavailable'), findsOneWidget);
      fail = false;
      pending = Completer<http.Response>();
      final wait = pending!;
      await tester.tap(find.text('重试'));
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      wait.complete(
        json({
          'items': [
            {'assetId': 'first', 'mediaUrl': imagePath},
          ],
          'nextCursor': 'next-page',
        }),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('album-first')));
      await tester.pumpAndSettle();
      expect(find.byType(InteractiveViewer), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();
      await tester.tap(find.text('加载更多'));
      await tester.pumpAndSettle();
      expect(find.byKey(const ValueKey('album-second')), findsOneWidget);
      expect(requests.any((r) => r.contains('cursor=next-page')), isTrue);
      empty = true;
      await tester.tap(find.byTooltip('刷新相册'));
      await tester.pumpAndSettle();
      expect(find.text('还没有照片'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'avatar is displayed in character list and chat and unsafe URLs are never fetched',
    (tester) async {
      final reads = <String>[];
      final api = YaojingServerApi(
        client: MockClient((r) async {
          reads.add(r.url.path);
          if (r.url.path == avatarPath) return http.Response.bytes(png, 200);
          if (r.url.path == '/api/v1/characters') {
            return json({
              'items': [
                {'id': 'fairy', 'name': 'Fairy', 'avatarUrl': avatarPath},
              ],
            });
          }
          if (r.url.path == '/api/v1/conversations') {
            return json({
              'items': [
                {
                  'id': 'chat',
                  'title': 'Chat',
                  'type': 'private',
                  'members': [
                    {'id': 'fairy', 'name': 'Fairy', 'avatarUrl': avatarPath},
                  ],
                },
              ],
            });
          }
          if (r.url.path.endsWith('/messages')) {
            return json({
              'items': [
                {
                  'id': 'm',
                  'role': 'assistant',
                  'characterId': 'fairy',
                  'content': 'Hello',
                },
              ],
            });
          }
          return json({'items': []});
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      expect(find.byType(CharacterAvatar), findsOneWidget);
      expect(reads, contains(avatarPath));
      await tester.tap(find.text('聊天').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Chat'));
      await tester.pumpAndSettle();
      expect(find.byType(CharacterAvatar), findsWidgets);
      await tester.pumpWidget(
        MaterialApp(
          home: CharacterAvatar(api: api, url: 'https://other.example/secret'),
        ),
      );
      await tester.pumpAndSettle();
      expect(reads.any((p) => p.contains('secret')), isFalse);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets('album thumbnail failure is retryable on a narrow screen', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    var imageReads = 0;
    const path = '/api/v1/media/22222222-2222-4222-8222-222222222222';
    final api = YaojingServerApi(
      client: MockClient((r) async {
        if (r.url.path.endsWith('/album')) {
          return json({
            'items': [
              {'assetId': 'one', 'mediaUrl': path},
            ],
            'nextCursor': null,
          });
        }
        imageReads++;
        expect(r.headers['authorization'], 'Bearer test-token');
        return imageReads == 1
            ? json({'message': 'Missing image'}, 503)
            : http.Response.bytes(png, 200);
      }),
    );
    addTearDown(api.close);
    await api.load();
    await tester.pumpWidget(
      MaterialApp(
        home: CharacterAlbumPage(
          api: api,
          character: const {'id': 'fairy', 'name': 'Fairy'},
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('图片加载失败，重试'));
    await tester.pumpAndSettle();
    expect(imageReads, 2);
    expect(find.byType(Image), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  testWidgets('new character cannot save before avatar upload finishes', (
    tester,
  ) async {
    final pending = Completer<http.Response>();
    final api = YaojingServerApi(
      client: MockClient((r) async {
        if (r.url.path == '/api/v1/character-avatars') return pending.future;
        if (r.url.path == avatarPath) return http.Response.bytes(png, 200);
        return json({'items': []});
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('数字人').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.person_add_alt_1));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('修改头像'));
    await tester.pump();
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, '保存'))
          .onPressed,
      isNull,
    );
    pending.complete(json({'avatarUrl': avatarPath}, 201));
    await tester.pumpAndSettle();
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, '保存'))
          .onPressed,
      isNotNull,
    );
  });
  testWidgets('new character can select and save its avatar', (tester) async {
    Map<String, dynamic>? saved;
    final api = YaojingServerApi(
      client: MockClient((r) async {
        if (r.url.path == '/api/v1/character-avatars') {
          return json({'avatarUrl': avatarPath}, 201);
        }
        if (r.url.path == avatarPath) return http.Response.bytes(png, 200);
        if (r.url.path == '/api/v1/characters' && r.method == 'POST') {
          saved = jsonDecode(r.body) as Map<String, dynamic>;
          return json({'id': 'new'}, 201);
        }
        return json({'items': []});
      }),
    );
    addTearDown(api.close);
    await tester.pumpWidget(YaojingDajiaApp(api: api));
    await tester.pumpAndSettle();
    await tester.tap(find.text('数字人').last);
    await tester.pumpAndSettle();
    await tester.tap(find.byIcon(Icons.person_add_alt_1));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('修改头像'));
    await tester.pumpAndSettle();
    await tester.enterText(
      find.widgetWithText(TextFormField, '名称'),
      'New fairy',
    );
    await tester.tap(find.text('保存'));
    await tester.pumpAndSettle();
    expect(saved?['avatarUrl'], avatarPath);
  });
  testWidgets(
    'device avatar upload persists and failed replacement keeps old avatar',
    (tester) async {
      await tester.binding.setSurfaceSize(const Size(900, 1100));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      var avatar = '';
      var fail = false;
      var uploads = 0;
      final api = YaojingServerApi(
        client: MockClient((r) async {
          if (r.url.path == '/api/v1/characters') {
            return json({
              'items': [
                {'id': 'fairy', 'name': 'Fairy', 'avatarUrl': avatar},
              ],
            });
          }
          if (r.url.path == '/api/v1/character-avatars' && r.method == 'POST') {
            uploads++;
            expect(r.headers['authorization'], 'Bearer test-token');
            expect(base64Decode(jsonDecode(r.body)['data'] as String), png);
            return fail
                ? json({'message': 'Upload unavailable'}, 503)
                : json({'avatarUrl': avatarPath}, 201);
          }
          if (r.url.path == '/api/v1/characters/fairy' && r.method == 'PUT') {
            avatar = jsonDecode(r.body)['avatarUrl'] as String;
            return json({'avatarUrl': avatar});
          }
          if (r.url.path == avatarPath) return http.Response.bytes(png, 200);
          return json({'items': []});
        }),
      );
      addTearDown(api.close);
      await tester.pumpWidget(YaojingDajiaApp(api: api));
      await tester.pumpAndSettle();
      await tester.tap(find.text('数字人').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fairy'));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('修改头像'));
      await tester.pumpAndSettle();
      expect(avatar, avatarPath);
      expect(uploads, 1);
      expect(find.byType(Image), findsWidgets);
      fail = true;
      await tester.tap(find.byTooltip('修改头像'));
      await tester.pumpAndSettle();
      expect(find.text('Upload unavailable'), findsOneWidget);
      expect(avatar, avatarPath);
      picker.cancel = true;
      await tester.tap(find.byTooltip('修改头像'));
      await tester.pumpAndSettle();
      expect(uploads, 2);
      expect(tester.takeException(), isNull);
    },
  );
}
