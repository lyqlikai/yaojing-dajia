import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:Kelivo/features/yaojing_dajia/settings_workspace.dart';
import 'configuration_pages_test.dart' as fixtures;

void main() {
  for (final brightness in Brightness.values) {
    for (final scale in [1.0, 2.0]) {
      testWidgets(
        'generation ${brightness.name} $scale narrow render and scoped saves',
        (tester) async {
          tester.view.physicalSize = const Size(390, 844);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          final output = Platform.environment['GENERATION_QA_DIR'];
          if (output != null) {
            await tester.runAsync(() async {
              final loader = FontLoader('GenerationQA')
                ..addFont(
                  Future.value(
                    ByteData.sublistView(
                      await File(
                        '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
                      ).readAsBytes(),
                    ),
                  ),
                );
              await loader.load();
            });
          }
          final writes = <Map<String, dynamic>>[];
          final stored = <String, dynamic>{};
          var fail = true;
          final api = await fixtures.apiFor((r) async {
            if (r.method == 'GET') {
              if (r.url.path.endsWith('/llm-api-profiles')) {
                return fixtures.json({
                  'items': [
                    fixtures.profile,
                    {...fixtures.profile, 'id': 'second', 'name': 'Secondary'},
                  ],
                });
              }
              if (r.url.path.endsWith('/model-generation')) {
                return fixtures.json({
                  'items': [
                    {
                      'modelId': 'a',
                      'dialect': 'openai-compatible',
                      'parameters': {'temperature': 0},
                      'capabilities': {
                        'reasoning_efforts': ['off', 'low'],
                      },
                    },
                    if (stored.isNotEmpty) stored,
                  ],
                });
              }
              return fixtures.json({'items': []});
            }
            final body = jsonDecode(r.body) as Map<String, dynamic>;
            writes.add({'path': r.url.path, ...body});
            if (fail) {
              return fixtures.json({
                'message': 'SECRET upstream diagnostic',
              }, 503);
            }
            stored
              ..clear()
              ..addAll(body);
            return fixtures.json(body);
          });
          addTearDown(api.close);
          final boundary = GlobalKey();
          await tester.pumpWidget(
            MaterialApp(
              theme: ThemeData(
                brightness: brightness,
                fontFamily: output == null ? null : 'GenerationQA',
              ),
              builder: (context, child) => MediaQuery(
                data: MediaQuery.of(
                  context,
                ).copyWith(textScaler: TextScaler.linear(scale)),
                child: child!,
              ),
              home: RepaintBoundary(
                key: boundary,
                child: SettingsWorkspace(api: api, onLogout: () async {}),
              ),
            ),
          );
          Future<void> tap(String label) async {
            await tester.pumpAndSettle();
            final finder = find.text(label).first;
            await tester.ensureVisible(finder);
            await tester.pumpAndSettle();
            await tester.tap(finder);
            await tester.pumpAndSettle();
          }

          Future<void> capture(String name) async {
            if (output == null) return;
            await tester.runAsync(() async {
              final image =
                  await (boundary.currentContext!.findRenderObject()!
                          as RenderRepaintBoundary)
                      .toImage();
              final bytes = (await image.toByteData(
                format: ui.ImageByteFormat.png,
              ))!.buffer.asUint8List();
              await Directory(output).create(recursive: true);
              await File(
                '$output/${brightness.name}-$scale-$name.png',
              ).writeAsBytes(bytes);
              image.dispose();
            });
          }

          await tap('Primary');
          await tap('配置此模型');
          final temp = find.byKey(const ValueKey('generation-temperature-a'));
          await tester.ensureVisible(temp);
          await tester.pumpAndSettle();
          expect(tester.widget<TextFormField>(temp).controller!.text, '0.0');
          await capture('parameters');
          await tester.enterText(temp, '0');
          final effort = find.byKey(const ValueKey('generation-reasoning-a'));
          await tester.ensureVisible(effort);
          await tester.tap(effort);
          await tester.pumpAndSettle();
          await tester.tap(find.text('off').last);
          await tester.pumpAndSettle();
          await tap('保存生成参数');
          expect(writes.single['parameters'], {
            'temperature': 0,
            'reasoning_effort': 'off',
          });
          expect(find.textContaining('SECRET'), findsNothing);
          expect(tester.widget<TextFormField>(temp).controller!.text, '0');
          fail = false;
          await tap('保存生成参数');
          expect(stored['parameters'], {
            'temperature': 0,
            'reasoning_effort': 'off',
          });
          await tester.ensureVisible(effort);
          await tester.tap(effort);
          await tester.pumpAndSettle();
          await tester.tap(find.text('服务商默认').last);
          await tester.pumpAndSettle();
          await tester.ensureVisible(temp);
          await tester.enterText(temp, '');
          await tap('保存生成参数');
          expect(stored['parameters'], isEmpty);
          await tester.ensureVisible(temp);
          await tester.enterText(temp, 'NaN');
          await tap('保存生成参数');
          expect(writes.length, 3);
          await tester.ensureVisible(temp);
          await tester.enterText(temp, '0.5');
          await tap('Secondary');
          await tap('配置此模型');
          expect(tester.widget<TextFormField>(temp).controller!.text, '0.0');
          await tap('Primary');
          expect(tester.widget<TextFormField>(temp).controller!.text, '0.5');
          final model = find.widgetWithText(TextField, '模型 ID（也可手动输入）');
          await tester.ensureVisible(model);
          await tester.enterText(model, 'unknown-model');
          await tap('配置此模型');
          final unknown = find.byKey(
            const ValueKey('generation-reasoning-unknown-model'),
          );
          expect(
            tester.widget<DropdownButtonFormField<String>>(unknown).onChanged,
            isNull,
          );
          await tester.ensureVisible(model);
          await tester.enterText(model, 'a');
          await tap('配置此模型');
          expect(tester.widget<TextFormField>(temp).controller!.text, '0.5');
          await tester.ensureVisible(effort);
          await tester.pumpAndSettle();
          await capture('reasoning');
          tester.view.viewInsets = const FakeViewPadding(bottom: 300);
          await tester.ensureVisible(temp);
          await tester.tap(temp);
          await tester.pumpAndSettle();
          await tester.sendKeyEvent(LogicalKeyboardKey.tab);
          await tester.pumpAndSettle();
          await capture('keyboard');
          tester.view.resetViewInsets();
          expect(
            writes.every(
              (w) =>
                  w['path'] ==
                  '/api/v1/llm-api-profiles/profile-1/model-generation',
            ),
            isTrue,
          );
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
}
