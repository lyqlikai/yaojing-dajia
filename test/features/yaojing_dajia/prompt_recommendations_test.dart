import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:Kelivo/features/yaojing_dajia/settings_workspace.dart';
import 'configuration_pages_test.dart' as fixtures;

void main() {
  testWidgets('server-ranked recommendations stay model scoped across drafts', (
    tester,
  ) async {
    final models = <String?>[];
    var writes = 0;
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
      if (r.url.path.endsWith('/llm-prompt-templates')) {
        final model = r.url.queryParameters['model'];
        models.add(model);
        return fixtures.json({
          'items': [
            if (model == 'a') ...[
              {
                'id': 'chat', 'name': 'Z chat', 'matched': 'model',
                'category': 'chat', 'specificity': 'model',
                // The server, not a second local glob filter, owns matching.
                'modelPatterns': ['server-alias/*'],
                'sourceLicense': 'MIT', 'content': 'Model draft',
              },
              {
                'id': 'code',
                'name': 'A code',
                'matched': 'model',
                'category': 'coding',
                'specificity': 'model',
                'content': 'Code draft',
              },
              {
                'id': 'provider',
                'name': 'Provider',
                'matched': 'provider',
                'category': 'chat',
                'specificity': 'provider',
                'content': 'Provider draft',
              },
            ],
            {
              'id': 'universal',
              'name': 'Fallback',
              'matched': 'universal',
              'category': 'chat',
              'specificity': 'universal',
              'sourceLicense': 'CC0',
              'content': 'Unknown model draft',
            },
          ],
        });
      }
      return fixtures.json({'items': []});
    });
    addTearDown(api.close);
    await tester.pumpWidget(
      MaterialApp(
        home: SettingsWorkspace(api: api, onLogout: () async {}),
      ),
    );
    Future<void> tap(Finder finder) async {
      await tester.pumpAndSettle();
      await tester.ensureVisible(finder);
      await tester.pumpAndSettle();
      await tester.tap(finder);
      await tester.pumpAndSettle();
    }

    Future<void> selectModel(String id) async {
      final field = find.widgetWithText(TextField, '模型 ID（也可手动输入）');
      await tester.ensureVisible(field);
      await tester.enterText(field, id);
      await tap(find.text('配置此模型'));
    }

    List<String?> templateIds(String model) => tester
        .widget<DropdownButton<String>>(
          find.descendant(
            of: find.byKey(ValueKey('prompt-template-$model')),
            matching: find.byType(DropdownButton<String>),
          ),
        )
        .items!
        .map((item) => item.value)
        .toList();
    final prompt = find.widgetWithText(TextField, '高级提示词（优先级 system）');
    await tester.pumpAndSettle();
    await tap(find.text('Primary'));
    await tap(find.text('配置此模型'));
    expect(models, ['a']);
    expect(templateIds('a'), ['chat', 'code', 'provider', 'universal']);
    await tap(find.byKey(const ValueKey('prompt-template-a')));
    expect(find.text('Z chat · 模型推荐'), findsWidgets);
    expect(find.text('Provider · 服务商推荐'), findsWidgets);
    expect(find.text('Fallback · 通用推荐'), findsWidgets);
    await tester.tap(find.text('Z chat · 模型推荐').last);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(prompt).controller!.text, isEmpty);
    expect(find.textContaining('MIT'), findsOneWidget);
    await tap(find.text('填入草稿'));
    expect(tester.widget<TextField>(prompt).controller!.text, 'Model draft');
    expect(
      tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value,
      isFalse,
    );
    expect(writes, 0);

    await selectModel('unknown/model +?&中文');
    expect(models, ['a', 'unknown/model +?&中文']);
    expect(templateIds('unknown/model +?&中文'), ['universal']);
    await tap(
      find.byKey(const ValueKey('prompt-template-unknown/model +?&中文')),
    );
    await tester.tap(find.text('Fallback · 通用推荐').last);
    await tester.pumpAndSettle();
    await tap(find.text('填入草稿'));
    expect(
      tester.widget<TextField>(prompt).controller!.text,
      'Unknown model draft',
    );
    await selectModel('a');
    expect(templateIds('a'), ['chat', 'code', 'provider', 'universal']);
    expect(tester.widget<TextField>(prompt).controller!.text, 'Model draft');
    await selectModel('unknown/model +?&中文');
    expect(templateIds('unknown/model +?&中文'), ['universal']);
    expect(
      tester.widget<TextField>(prompt).controller!.text,
      'Unknown model draft',
    );
    expect(models, ['a', 'unknown/model +?&中文']);
    expect(writes, 0);
    expect(tester.takeException(), isNull);
  });
}
