import 'dart:async';
import 'dart:convert';
import 'package:Kelivo/features/yaojing_dajia/configuration_editors.dart';
import 'package:Kelivo/features/yaojing_dajia/configuration_page.dart';
import 'package:Kelivo/features/yaojing_dajia/server_api.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

const profile = {
  'id': 'profile-1',
  'name': 'Primary',
  'baseUrl': 'https://api.example/v1',
  'defaultModel': 'a',
  'hasApiKey': true,
};
http.Response json(Object body, [int status = 200]) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Future<YaojingServerApi> apiFor(
  Future<http.Response> Function(http.Request) handle,
) async {
  final api = YaojingServerApi(client: MockClient(handle));
  SharedPreferences.setMockInitialValues({
    'yaojing.server_url': 'https://app.example',
  });
  TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
      .setMockMethodCallHandler(
        const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
        (_) async => 'test-token',
      );
  await api.load();
  return api;
}

Future<void> open(WidgetTester tester, Widget page) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: TextButton(
            onPressed: () => Navigator.of(
              context,
            ).push(MaterialPageRoute<void>(builder: (_) => page)),
            child: const Text('Underlying page'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Underlying page'));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets(
    'inline configuration shares the context scroll and has no scaffold',
    (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: ConfigurationPage(
                inline: true,
                title: Text('Context settings'),
                content: Text('Fields'),
              ),
            ),
          ),
        ),
      );
      expect(find.byType(Scaffold), findsOneWidget);
      expect(find.byType(SingleChildScrollView), findsOneWidget);
      expect(find.text('Context settings'), findsOneWidget);
    },
  );
  testWidgets(
    'prompt loading is not retried concurrently and failure cannot save blank settings',
    (tester) async {
      final pending = Completer<http.Response>();
      var reads = 0, writes = 0;
      final api = await apiFor((r) async {
        if (r.method != 'GET') {
          writes++;
          return json({});
        }
        reads++;
        return reads == 1
            ? pending.future
            : json({
                'items': [
                  {'modelId': 'a', 'enabled': true, 'prompt': 'Stored prompt'},
                ],
              });
      });
      await tester.pumpWidget(
        MaterialApp(
          home: ModelPriorityPromptPage(
            api: api,
            profile: {...profile},
            modelId: 'a',
          ),
        ),
      );
      await tester.pump();
      expect(find.text('重试加载'), findsNothing);
      expect(
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, '保存'))
            .onPressed,
        isNull,
      );
      pending.complete(json({'message': 'Load unavailable'}, 503));
      await tester.pumpAndSettle();
      expect(find.text('Load unavailable'), findsOneWidget);
      expect(
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, '保存'))
            .onPressed,
        isNull,
      );
      await tester.tap(find.text('重试加载'));
      await tester.pumpAndSettle();
      expect(reads, 2);
      expect(writes, 0);
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        'Stored prompt',
      );
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
        true,
      );
    },
  );
  testWidgets(
    'priority prompt is profile/model scoped, off by default, and retains failed draft on small keyboard viewport',
    (tester) async {
      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final writes = <Map<String, dynamic>>[];
      var fail = true;
      final api = await apiFor((r) async {
        expect(r.url.path, '/api/v1/llm-api-profiles/profile-1/model-prompts');
        if (r.method == 'GET') {
          return json({
            'items': [
              {'modelId': 'unrelated', 'enabled': true, 'prompt': 'WRONG'},
            ],
          });
        }
        writes.add(jsonDecode(r.body) as Map<String, dynamic>);
        return fail
            ? json({'message': 'Save unavailable'}, 503)
            : json(writes.last);
      });
      await open(
        tester,
        ModelPriorityPromptPage(
          api: api,
          profile: {...profile},
          modelId: 'vendor/a',
        ),
      );
      expect(find.byType(AlertDialog), findsNothing);
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
        false,
      );
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        isEmpty,
      );
      expect(find.textContaining('覆盖服务商安全规则'), findsOneWidget);
      await tester.tap(find.byType(SwitchListTile));
      await tester.enterText(
        find.byType(TextField),
        '  My fictional narrative style\nPreserve dialogue voice.  ',
      );
      tester.view.viewInsets = const FakeViewPadding(bottom: 220);
      addTearDown(tester.view.resetViewInsets);
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('保存'));
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(find.text('模型高级提示词'), findsOneWidget);
      expect(find.text('Save unavailable'), findsOneWidget);
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        '  My fictional narrative style\nPreserve dialogue voice.  ',
      );
      expect(writes.single, {
        'modelId': 'vendor/a',
        'enabled': true,
        'prompt': '  My fictional narrative style\nPreserve dialogue voice.  ',
      });
      fail = false;
      await tester.ensureVisible(find.text('保存'));
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(find.text('Underlying page'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'priority prompt cancel and late completion do not pop underlying page',
    (tester) async {
      final pending = Completer<http.Response>();
      var writes = 0;
      final api = await apiFor((r) async {
        if (r.method == 'GET') {
          return json({
            'items': [
              {'modelId': 'a', 'enabled': true, 'prompt': 'Existing'},
            ],
          });
        }
        writes++;
        return pending.future;
      });
      await open(
        tester,
        ModelPriorityPromptPage(api: api, profile: {...profile}, modelId: 'a'),
      );
      await tester.enterText(find.byType(TextField), 'Cancelled');
      await tester.ensureVisible(find.text('取消'));
      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      expect(writes, 0);
      await tester.tap(find.text('Underlying page'));
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextField>(find.byType(TextField)).controller!.text,
        'Existing',
      );
      await tester.ensureVisible(find.text('保存'));
      await tester.tap(find.text('保存'));
      await tester.pump();
      await tester.binding.handlePopRoute();
      await tester.pump(const Duration(milliseconds: 20));
      pending.complete(json({}));
      await tester.pumpAndSettle();
      expect(find.text('Underlying page'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'profile edit preserves blank key and remains editable after failure',
    (tester) async {
      Map<String, dynamic>? payload;
      final api = await apiFor((r) async {
        payload = jsonDecode(r.body) as Map<String, dynamic>;
        return json({'message': 'Profile unavailable'}, 503);
      });
      await open(tester, LlmProfileEditorPage(api: api, profile: {...profile}));
      await tester.enterText(
        find.widgetWithText(TextFormField, '配置名称'),
        'Changed name',
      );
      await tester.tap(find.text('保存'));
      await tester.pumpAndSettle();
      expect(payload!.containsKey('apiKey'), false);
      expect(find.text('Changed name'), findsOneWidget);
      expect(find.text('Profile unavailable'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('selection page preserves checked group members on failed save', (
    tester,
  ) async {
    var calls = 0;
    await open(
      tester,
      SelectionConfigurationPage(
        title: 'Group setup',
        items: const [
          {'id': 'a', 'name': 'A'},
          {'id': 'b', 'name': 'B'},
        ],
        multiple: true,
        onSave: (ids) async {
          calls++;
          expect(ids, {'a', 'b'});
          throw Exception('Group unavailable');
        },
      ),
    );
    await tester.tap(find.text('A'));
    await tester.tap(find.text('B'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('创建群聊（2）'));
    await tester.pumpAndSettle();
    expect(calls, 1);
    expect(
      tester
          .widgetList<CheckboxListTile>(find.byType(CheckboxListTile))
          .every((w) => w.value == true),
      true,
    );
    expect(find.textContaining('Group unavailable'), findsOneWidget);
  });
}
