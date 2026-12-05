import 'dart:convert';

import 'package:http/http.dart' as http;

class YaojingReleaseInfo {
  const YaojingReleaseInfo({
    required this.tagName,
    required this.name,
    required this.releaseUrl,
    required this.downloadUrl,
    required this.isNewer,
  });

  final String tagName;
  final String name;
  final String releaseUrl;
  final String downloadUrl;
  final bool isNewer;
}

class YaojingReleaseChecker {
  YaojingReleaseChecker({http.Client? client})
    : _client = client ?? http.Client();

  static final _releaseUri = Uri.https(
    'api.github.com',
    '/repos/lyqlikai/yaojing-dajia/releases/latest',
  );
  final http.Client _client;

  Future<YaojingReleaseInfo> check({required String currentVersion}) async {
    final response = await _client
        .get(
          _releaseUri,
          headers: const {
            'accept': 'application/vnd.github+json',
            'user-agent': 'YaojingDajia-Android',
          },
        )
        .timeout(const Duration(seconds: 15));
    if (response.statusCode != 200) {
      throw http.ClientException(
        'GitHub Release 查询失败（${response.statusCode}）。',
        _releaseUri,
      );
    }
    final payload = jsonDecode(response.body);
    if (payload is! Map<String, dynamic>) {
      throw const FormatException('GitHub 返回了无效的 Release 数据。');
    }
    final tag = payload['tag_name']?.toString() ?? '';
    final releaseUrl = payload['html_url']?.toString() ?? '';
    final assets = payload['assets'];
    final apk = assets is List
        ? assets.whereType<Map>().cast<Map>().firstWhere(
            (asset) =>
                asset['name']?.toString().toLowerCase().endsWith('.apk') ??
                false,
            orElse: () => const <String, dynamic>{},
          )
        : const <String, dynamic>{};
    final apkUrl = apk['browser_download_url']?.toString();
    if (tag.isEmpty || releaseUrl.isEmpty) {
      throw const FormatException('GitHub Release 缺少版本号或页面地址。');
    }
    return YaojingReleaseInfo(
      tagName: tag,
      name: payload['name']?.toString().trim().isNotEmpty == true
          ? payload['name'].toString()
          : tag,
      releaseUrl: releaseUrl,
      downloadUrl: apkUrl?.isNotEmpty == true ? apkUrl! : releaseUrl,
      isNewer: _compareVersions(tag, currentVersion) > 0,
    );
  }

  static int _compareVersions(String left, String right) {
    final pattern = RegExp(r'^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$');
    final leftMatch = pattern.firstMatch(left.trim());
    final rightMatch = pattern.firstMatch(right.trim());
    if (leftMatch == null || rightMatch == null) {
      throw const FormatException('版本号必须使用 major.minor.patch 格式。');
    }
    for (var index = 1; index <= 3; index++) {
      final comparison = int.parse(
        leftMatch.group(index)!,
      ).compareTo(int.parse(rightMatch.group(index)!));
      if (comparison != 0) return comparison;
    }
    return 0;
  }

  void close() => _client.close();
}
