import 'package:Kelivo/features/yaojing_dajia/client_app.dart';
import 'package:Kelivo/features/yaojing_dajia/release_checker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher_platform_interface/url_launcher_platform_interface.dart';

class _Launcher extends UrlLauncherPlatform {
  @override
  get linkDelegate => null;
  final opened = <String>[];
  @override
  Future<bool> launchUrl(String url, LaunchOptions options) async {
    opened.add(url);
    return true;
  }
}

void main() {
  setUp(() {
    PackageInfo.setMockInitialValues(
      appName: 'test',
      packageName: 'test',
      version: '0.1.3',
      buildNumber: '1',
      buildSignature: '',
    );
  });

  testWidgets(
    'proxy blocks both domains: safe failure, manual link, no false current',
    (tester) async {
      var calls = 0;
      final launcher = _Launcher();
      final original = UrlLauncherPlatform.instance;
      UrlLauncherPlatform.instance = launcher;
      addTearDown(() => UrlLauncherPlatform.instance = original);
      final checker = YaojingReleaseChecker(
        client: MockClient((_) async {
          calls++;
          return http.Response(
            '<html>proxy denied SECRET</html>',
            403,
            headers: {'retry-after': '120'},
          );
        }),
      );
      await tester.pumpWidget(
        MaterialApp(home: YaojingAboutPage(checker: checker)),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('暂时无法检查更新'), findsOneWidget);
      expect(find.textContaining('SECRET'), findsNothing);
      expect(find.textContaining('已是最新版本'), findsNothing);
      expect(find.text('下载 / 更新'), findsNothing);
      await tester.tap(find.text('查看 GitHub Release'));
      await tester.pumpAndSettle();
      expect(launcher.opened, [YaojingReleaseChecker.manualReleaseUrl]);
      await tester.tap(find.text('重试'));
      await tester.pumpAndSettle();
      expect(calls, 2);
    },
  );

  testWidgets('proxy 403 recovered by official web shows newer release download', (
    tester,
  ) async {
    final launcher = _Launcher();
    final original = UrlLauncherPlatform.instance;
    UrlLauncherPlatform.instance = launcher;
    addTearDown(() => UrlLauncherPlatform.instance = original);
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
              'location': '/lyqlikai/yaojing-dajia/releases/tag/v0.1.4',
            },
          );
        }
        return http.Response(
          '<a href="/lyqlikai/yaojing-dajia/releases/download/v0.1.4/app.apk">APK</a>',
          200,
        );
      }),
    );
    await tester.pumpWidget(
      MaterialApp(home: YaojingAboutPage(checker: checker)),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('发现新版本'), findsOneWidget);
    expect(find.textContaining('暂时无法检查更新'), findsNothing);
    await tester.tap(find.text('下载 / 更新'));
    await tester.pumpAndSettle();
    expect(launcher.opened, [
      'https://github.com/lyqlikai/yaojing-dajia/releases/download/v0.1.4/app.apk',
    ]);
  });
}
