import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:flutter_test/flutter_test.dart';
import 'package:Kelivo/features/yaojing_dajia/settings_workspace.dart';
import 'configuration_pages_test.dart' as fixtures;

class Routes extends NavigatorObserver {
  int pushes = 0;
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    pushes++;
  }
}

void main() {
  testWidgets(
    'prompt load failure cannot submit blanks and late load after disposal is ignored',
    (tester) async {
      final pending = Completer<http.Response>();
      var reads = 0, writes = 0;
      final api = await fixtures.apiFor((r) async {
        if (r.method != 'GET') {
          writes++;
          return fixtures.json({});
        }
        if (r.url.path.endsWith('/llm-api-profiles')) {
          return fixtures.json({
            'items': [fixtures.profile],
          });
        }
        if (r.url.path.endsWith('/model-prompts')) {
          reads++;
          return reads == 1
              ? fixtures.json({'message': 'unavailable'}, 503)
              : pending.future;
        }
        return fixtures.json({'items': []});
      });
      await tester.pumpWidget(
        MaterialApp(
          home: SettingsWorkspace(api: api, onLogout: () async {}),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Primary'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('配置此模型'));
      await tester.tap(find.text('配置此模型'));
      await tester.pumpAndSettle();
      expect(find.textContaining('模型配置加载失败'), findsOneWidget);
      expect(find.text('保存模型提示词'), findsNothing);
      expect(writes, 0);
      await tester.tap(find.text('配置此模型'));
      await tester.pump();
      await tester.pumpWidget(const MaterialApp(home: Text('Destination')));
      pending.complete(
        fixtures.json({
          'items': [
            {'modelId': 'a', 'prompt': 'late', 'enabled': true},
          ],
        }),
      );
      await tester.pumpAndSettle();
      expect(find.text('Destination'), findsOneWidget);
      expect(writes, 0);
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'profile switch retains isolated failed drafts and cancel preserves stored secrets',
    (tester) async {
      final writes = <Map<String, dynamic>>[];
      var fail = true;
      final api = await fixtures.apiFor((r) async {
        if (r.method == 'GET') {
          if (r.url.path.endsWith('/llm-api-profiles')) {
            return fixtures.json({
              'items': [
                {...fixtures.profile, 'id': 'a', 'name': 'Alpha'},
                {...fixtures.profile, 'id': 'b', 'name': 'Beta'},
              ],
            });
          }
          if (r.url.path.endsWith('/model-prompts')) {
            return fixtures.json({
              'items': [
                {
                  'modelId': 'a',
                  'enabled': false,
                  'prompt': r.url.path.contains('/a/')
                      ? 'Alpha stored'
                      : 'Beta stored',
                },
              ],
            });
          }
          return fixtures.json({'items': []});
        }
        writes.add({
          'path': r.url.path,
          ...jsonDecode(r.body) as Map<String, dynamic>,
        });
        return fail
            ? fixtures.json({'message': 'unavailable'}, 503)
            : fixtures.json({...fixtures.profile, 'id': 'a', 'name': 'Alpha'});
      });
      await tester.pumpWidget(
        MaterialApp(
          home: SettingsWorkspace(api: api, onLogout: () async {}),
        ),
      );
      await tester.pumpAndSettle();
      Future<void> tap(String text) async {
        await tester.pumpAndSettle();
        await tester.ensureVisible(find.text(text).first);
        await tester.pumpAndSettle();
        await tester.tap(find.text(text).first);
        await tester.pumpAndSettle();
      }

      await tap('Alpha');
      final name = find.widgetWithText(TextFormField, '配置名称');
      await tester.enterText(name, 'Alpha draft');
      await tap('保存 API 配置');
      expect(find.textContaining('保存失败'), findsOneWidget);
      await tap('Beta');
      expect(tester.widget<TextFormField>(name).controller!.text, 'Beta');
      await tap('配置此模型');
      final prompt = find.widgetWithText(TextField, '高级提示词（优先级 system）');
      expect(tester.widget<TextField>(prompt).controller!.text, 'Beta stored');
      await tester.enterText(prompt, 'Beta draft');
      await tap('Alpha');
      expect(
        tester.widget<TextFormField>(name).controller!.text,
        'Alpha draft',
      );
      await tap('配置此模型');
      expect(tester.widget<TextField>(prompt).controller!.text, 'Alpha stored');
      await tester.enterText(prompt, 'Alpha draft prompt');
      await tap('保存模型提示词');
      expect(
        tester.widget<TextField>(prompt).controller!.text,
        'Alpha draft prompt',
      );
      await tap('Beta');
      expect(tester.widget<TextField>(prompt).controller!.text, 'Beta draft');
      await tap('取消提示词修改');
      expect(tester.widget<TextField>(prompt).controller!.text, 'Beta stored');
      await tap('Alpha');
      await tap('取消');
      expect(tester.widget<TextFormField>(name).controller!.text, 'Alpha');
      fail = false;
      await tap('保存 API 配置');
      expect(writes.last.containsKey('apiKey'), false);
      expect(writes.last.containsKey('customHeaders'), false);
      expect(
        writes.where((w) => w['path'].toString().contains('/b/')),
        isEmpty,
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'prompt template fills only the selected model draft after confirmation',
    (tester) async {
      final writes = <Map<String, dynamic>>[];
      final templateModels = <String?>[];
      final api = await fixtures.apiFor((r) async {
        if (r.method == 'GET') {
          if (r.url.path.endsWith('/llm-api-profiles')) {
            return fixtures.json({
              'items': [fixtures.profile],
            });
          }
          if (r.url.path.endsWith('/model-prompts')) {
            return fixtures.json({
              'items': [
                {
                  'modelId': 'a',
                  'enabled': false,
                  'prompt': 'Existing draft text',
                },
              ],
            });
          }
          if (r.url.path.endsWith('/llm-prompt-templates')) {
            templateModels.add(r.url.queryParameters['model']);
            return fixtures.json({
              'items': [
                {
                  'id': 'neutral',
                  'name': '清晰自然的叙述',
                  'description': '通用清晰表达',
                  'modelPatterns': ['a*'],
                  'family': 'general',
                  'matched': 'model',
                  'category': 'chat',
                  'specificity': 'model',
                  'sourceLicense': 'CC0',
                  'content': '请保持清晰、自然。',
                },
              ],
            });
          }
          return fixtures.json({'items': []});
        }
        writes.add(jsonDecode(r.body) as Map<String, dynamic>);
        return fixtures.json({});
      });
      await tester.pumpWidget(
        MaterialApp(
          home: SettingsWorkspace(api: api, onLogout: () async {}),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Primary'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('配置此模型'));
      await tester.tap(find.text('配置此模型'));
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.text('提示词模板'));
      final dropdown = find.byKey(const ValueKey('prompt-template-a'));
      expect(templateModels, ['a']);
      await tester.ensureVisible(dropdown);
      await tester.tap(dropdown);
      await tester.pumpAndSettle();
      expect(find.text('不匹配模型'), findsNothing);
      await tester.tap(find.text('清晰自然的叙述 · 模型推荐').last);
      await tester.pumpAndSettle();
      expect(find.textContaining('现有草稿有内容'), findsOneWidget);
      expect(writes, isEmpty);
      final prompt = find.widgetWithText(TextField, '高级提示词（优先级 system）');
      expect(
        tester.widget<TextField>(prompt).controller!.text,
        'Existing draft text',
      );
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
        isFalse,
      );

      await tester.tap(find.text('保留现有草稿'));
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextField>(prompt).controller!.text,
        'Existing draft text',
      );
      expect(writes, isEmpty);
      await tester.tap(dropdown);
      await tester.pumpAndSettle();
      await tester.tap(find.text('清晰自然的叙述 · 模型推荐').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('确认替换草稿'));
      await tester.pumpAndSettle();
      expect(
        tester.widget<TextField>(prompt).controller!.text,
        contains('清晰、自然'),
      );
      expect(
        tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
        isFalse,
      );
      expect(writes, isEmpty);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'workspace completes profile and model prompt without another route',
    (tester) async {
      final writes = <Map<String, dynamic>>[];
      final api = await fixtures.apiFor((r) async {
        if (r.method == 'GET') return fixtures.json({'items': <Object>[]});
        final body = jsonDecode(r.body) as Map<String, dynamic>;
        writes.add(body);
        return fixtures.json({'id': 'new-profile', ...body});
      });
      final routes = Routes();
      await tester.pumpWidget(
        MaterialApp(
          navigatorObservers: [routes],
          home: SettingsWorkspace(api: api, onLogout: () async {}),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('新增 LLM API'));
      await tester.pumpAndSettle();
      Future<void> fill(String label, String value) async {
        final field = find.widgetWithText(TextFormField, label);
        await tester.ensureVisible(field);
        await tester.enterText(field, value);
      }

      await fill('配置名称', 'New provider');
      await fill('Base URL', 'https://models.example/v1');
      await fill('API Key', 'fixture-only-key');
      await fill('自定义请求头（JSON）', '{"X-Project":"fiction"}');
      await fill('默认模型 ID', 'vendor/model');
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('保存 API 配置'));
      await tester.tap(find.text('保存 API 配置'));
      await tester.pumpAndSettle();
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('配置此模型'));
      await tester.tap(find.text('配置此模型'));
      await tester.pumpAndSettle();
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('启用优先级系统提示词'));
      await tester.tap(find.text('启用优先级系统提示词'));
      final prompt = find.widgetWithText(TextField, '高级提示词（优先级 system）');
      await tester.ensureVisible(prompt);
      await tester.enterText(prompt, 'Keep the character voice.');
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('保存模型提示词'));
      await tester.tap(find.text('保存模型提示词'));
      await tester.pumpAndSettle();
      expect(writes.first['customHeaders'], {'X-Project': 'fiction'});
      expect(writes.last, {
        'modelId': 'vendor/model',
        'enabled': true,
        'prompt': 'Keep the character voice.',
      });
      expect(routes.pushes, 1);
      await tester.ensureVisible(find.text('新增 LLM API').first);
      await tester.tap(find.text('新增 LLM API').first);
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<TextFormField>(find.widgetWithText(TextFormField, '配置名称'))
            .controller!
            .text,
        isEmpty,
      );
      expect(tester.takeException(), isNull);
    },
  );
}
