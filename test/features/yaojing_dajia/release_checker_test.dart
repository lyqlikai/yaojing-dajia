import 'dart:convert';

import 'package:Kelivo/features/yaojing_dajia/release_checker.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test(
    'reads the latest public release and selects its APK download asset',
    () async {
      Uri? requested;
      final checker = YaojingReleaseChecker(
        client: MockClient((request) async {
          requested = request.url;
          return http.Response(
            jsonEncode({
              'tag_name': 'v1.2.0',
              'name': 'Version 1.2.0',
              'html_url':
                  'https://github.com/lyqlikai/yaojing-dajia/releases/tag/v1.2.0',
              'assets': [
                {
                  'name': 'app-release.apk',
                  'browser_download_url': 'https://github.com/download/app.apk',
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
      expect(release.downloadUrl, 'https://github.com/download/app.apk');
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
              'html_url': 'https://github.com/release',
              'assets': [],
            }),
            200,
          ),
        ),
      );
      final release = await checker.check(currentVersion: '1.1.0');
      expect(release.isNewer, isFalse);
      expect(release.downloadUrl, 'https://github.com/release');
    },
  );
}
