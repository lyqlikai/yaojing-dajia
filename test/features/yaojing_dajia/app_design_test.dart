import 'dart:convert';
import 'dart:io';
import 'package:Kelivo/features/yaojing_dajia/client_app.dart';
import 'package:Kelivo/features/yaojing_dajia/server_api.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

Future<void> openApp(WidgetTester tester) async {
  SharedPreferences.setMockInitialValues({
    'yaojing.server_url': 'https://fixture.example',
  });
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
    const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
    (call) async => call.method == 'read' ? 'token' : null,
  );
  final api = YaojingServerApi(
    client: MockClient((request) async {
      final data = switch (request.url.path) {
        '/api/v1/me' => {'id': 'owner'},
        '/api/v1/conversations' => {
          'items': [
            {
              'id': 'chat',
              'title': '午后的茶与故事',
              'type': 'private',
              'lastMessage': '今天想听什么故事？',
              'members': [
                {'id': 'fairy', 'name': '小妖'},
              ],
            },
          ],
        },
        '/api/v1/characters' => {
          'items': [
            {
              'id': 'fairy',
              'name': '小妖',
              'systemPrompt': '温柔、好奇，喜欢分享故事。',
              'location': '杭州',
            },
          ],
        },
        '/api/v1/llm-api-profiles' => {
          'items': [
            {
              'id': 'profile',
              'name': '我的模型',
              'baseUrl': 'https://api.example',
              'defaultModel': 'story-model',
              'hasApiKey': true,
            },
          ],
        },
        _ => {'items': []},
      };
      return http.Response(
        jsonEncode(data),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );
    }),
  );
  await tester.pumpWidget(
    RepaintBoundary(
      key: const ValueKey('visual-capture'),
      child: YaojingDajiaApp(api: api),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  // Optional real-font inspection; ordinary CI goldens remain deterministic.
  final visualFont = Platform.environment['APP_VISUAL_FONT'];
  final captureDir =
      Platform.environment['APP_VISUAL_CAPTURE_DIR'] ?? 'goldens';
  setUpAll(() async {
    if (visualFont != null) {
      final bytes = ByteData.sublistView(await File(visualFont).readAsBytes());
      for (final family in ['Roboto', 'Ahem']) {
        await (FontLoader(family)..addFont(Future.value(bytes))).load();
      }
      await (FontLoader(
        'MaterialIcons',
      )..addFont(rootBundle.load('fonts/MaterialIcons-Regular.otf'))).load();
    }
  });
  testWidgets(
    'custom app follows system dark appearance with neutral surfaces',
    (tester) async {
      tester.platformDispatcher.platformBrightnessTestValue = Brightness.dark;
      addTearDown(tester.platformDispatcher.clearPlatformBrightnessTestValue);
      await openApp(tester);
      final theme = Theme.of(tester.element(find.text('最近对话')));
      expect(theme.brightness, Brightness.dark);
      expect(theme.scaffoldBackgroundColor, const Color(0xFF141416));
      expect(
        theme.iconButtonTheme.style?.minimumSize?.resolve({}),
        const Size(48, 48),
      );
    },
  );

  testWidgets(
    'wide app shell uses a rail while narrow shell keeps bottom navigation',
    (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(960, 600);
      addTearDown(tester.view.reset);
      await openApp(tester);
      expect(find.byType(NavigationRail), findsOneWidget);
      expect(find.byType(NavigationBar), findsNothing);
      tester.view.physicalSize = const Size(390, 844);
      await tester.pumpAndSettle();
      expect(find.byType(NavigationRail), findsNothing);
      expect(find.byType(NavigationBar), findsOneWidget);
    },
  );

  for (final scale in [1.0, 1.5, 2.0]) {
    testWidgets('phone sections remain usable at text scale $scale', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(390, 844);
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      tester.platformDispatcher.accessibilityFeaturesTestValue =
          FakeAccessibilityFeatures(disableAnimations: true);
      addTearDown(() {
        tester.view.reset();
        tester.platformDispatcher.clearTextScaleFactorTestValue();
        tester.platformDispatcher.clearAccessibilityFeaturesTestValue();
      });
      await openApp(tester);
      for (final icon in [
        Icons.face_outlined,
        Icons.bar_chart_outlined,
        Icons.settings_outlined,
        Icons.chat_bubble_outline,
      ]) {
        await tester.tap(
          find.descendant(
            of: find.byType(NavigationBar),
            matching: find.byIcon(icon),
          ),
        );
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        expect(find.byType(NavigationBar), findsOneWidget);
      }
    });
  }

  for (final scale in [1.0, 2.0]) {
    for (final brightness in [Brightness.light, Brightness.dark]) {
      testWidgets(
        'settings workspace renders phone ${brightness.name} scale $scale',
        (tester) async {
          tester.view.devicePixelRatio = 1;
          tester.view.physicalSize = const Size(390, 844);
          tester.platformDispatcher.textScaleFactorTestValue = scale;
          tester.platformDispatcher.platformBrightnessTestValue = brightness;
          addTearDown(() {
            tester.view.reset();
            tester.platformDispatcher.clearTextScaleFactorTestValue();
            tester.platformDispatcher.clearPlatformBrightnessTestValue();
          });
          await openApp(tester);
          await tester.tap(find.text('设置').last);
          await tester.pumpAndSettle();
          Future<void> capture(String state) async {
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull);
            if (visualFont != null) {
              await expectLater(
                find.byKey(const ValueKey('visual-capture')),
                matchesGoldenFile(
                  '$captureDir/settings-$state-${brightness.name}-${scale.toInt()}x.png',
                ),
              );
            }
          }

          await capture('overview');
          await tester.tap(find.text('我的模型'));
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('配置名称'));
          await capture('connection');
          await tester.ensureVisible(find.text('配置此模型'));
          await tester.tap(find.text('配置此模型'));
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('启用优先级系统提示词'));
          await capture('prompt');
          tester.view.viewInsets = const FakeViewPadding(bottom: 300);
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('保存模型提示词'));
          expect(find.text('保存模型提示词').hitTestable(), findsOneWidget);
          await capture('keyboard');
          tester.view.viewInsets = const FakeViewPadding();
          await tester.ensureVisible(find.text('媒体服务配置'));
          await tester.tap(find.text('媒体服务配置'));
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('图片生成 · Latent'));
          await capture('media');
          expect(tester.takeException(), isNull);
        },
      );
    }
  }

  testWidgets('narrow light and dark phone renders stay usable at large text', (
    tester,
  ) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(390, 844);
    tester.binding.platformDispatcher.textScaleFactorTestValue = 2;
    tester.platformDispatcher.platformBrightnessTestValue = Brightness.light;
    addTearDown(() {
      tester.binding.platformDispatcher.clearTextScaleFactorTestValue();
      tester.platformDispatcher.clearPlatformBrightnessTestValue();
      tester.view.reset();
    });
    await openApp(tester);
    expect(tester.takeException(), isNull);
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(const ValueKey('visual-capture')),
    );
    debugPrint('capture size: ${boundary.size}');
    expect(boundary.size, const Size(390, 844));
    await expectLater(
      find.byKey(const ValueKey('visual-capture')),
      matchesGoldenFile('$captureDir/app-light-phone.png'),
    );
    tester.binding.platformDispatcher.platformBrightnessTestValue =
        Brightness.dark;
    await tester.pumpAndSettle();
    await expectLater(
      find.byKey(const ValueKey('visual-capture')),
      matchesGoldenFile('$captureDir/app-dark-phone.png'),
    );
  });
}
