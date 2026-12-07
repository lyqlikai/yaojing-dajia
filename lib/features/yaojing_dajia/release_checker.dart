import 'dart:async';
import 'dart:convert';

import 'package:clock/clock.dart';
import 'package:html/parser.dart' as html;
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart' show parseHttpDate;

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

class YaojingReleaseCheckException implements Exception {
  YaojingReleaseCheckException(this.diagnostics);
  final List<String> diagnostics;

  @override
  String toString() =>
      '暂时无法检查更新，请稍后重试，或手动查看 GitHub Release。'
      '若使用代理，请检查代理连接。\n${diagnostics.join('；')}';
}

class YaojingReleaseChecker {
  YaojingReleaseChecker({http.Client? client})
    : _client = client ?? http.Client();

  static final _releaseUri = Uri.https(
    'api.github.com',
    '/repos/lyqlikai/yaojing-dajia/releases/latest',
  );
  final http.Client _client;
  final _cooldowns = <String, ({DateTime until, String reason})>{};
  Future<YaojingReleaseInfo>? _inFlight;
  final _activeRequests = <Completer<void>>{};
  bool _closed = false;
  List<String> _lastDiagnostics = const [];
  List<String> get lastDiagnostics => List.unmodifiable(_lastDiagnostics);

  // One request per route, no immediate retries. Reuse the existing HTTP
  // transport; do not override proxy routing or certificate verification.
  static const _requestTimeout = Duration(seconds: 6);
  static const _totalTimeout = Duration(seconds: 18);

  Future<YaojingReleaseInfo> check({required String currentVersion}) async {
    final pending = _inFlight ??= _check(currentVersion);
    try {
      final release = await pending;
      return YaojingReleaseInfo(
        tagName: release.tagName,
        name: release.name,
        releaseUrl: release.releaseUrl,
        downloadUrl: release.downloadUrl,
        isNewer: _compareVersions(release.tagName, currentVersion) > 0,
      );
    } finally {
      if (identical(_inFlight, pending)) _inFlight = null;
    }
  }

  Future<YaojingReleaseInfo> _check(String currentVersion) async {
    final diagnostics = <String>[];
    try {
      return await (() async {
        try {
          return await _checkApi(currentVersion);
        } on Exception catch (error) {
          diagnostics.add(_diagnostic('API', error));
        }
        try {
          return await _checkWeb(currentVersion);
        } on Exception catch (error) {
          diagnostics.add(_diagnostic('网页', error));
          throw YaojingReleaseCheckException(List.unmodifiable(diagnostics));
        }
      })().timeout(_totalTimeout);
    } on TimeoutException {
      _abortRequests();
      diagnostics.add('更新检查总超时');
      throw YaojingReleaseCheckException(List.unmodifiable(diagnostics));
    } finally {
      _lastDiagnostics = List.unmodifiable(diagnostics);
    }
  }

  Future<YaojingReleaseInfo> _checkApi(String currentVersion) async {
    final response = await _get(_releaseUri, 'API');
    final payload = jsonDecode(response.body);
    if (payload is! Map<String, dynamic>) {
      throw const FormatException('GitHub 返回了无效的 Release 数据。');
    }
    final tag = payload['tag_name'];
    final releaseUrl = payload['html_url'];
    final assets = payload['assets'];
    if (tag is! String ||
        !_stableVersion.hasMatch(tag) ||
        payload['draft'] != false ||
        payload['prerelease'] != false ||
        (payload['name'] != null && payload['name'] is! String) ||
        releaseUrl is! String ||
        !_validRelease(Uri.parse(releaseUrl), tag) ||
        assets is! List) {
      throw const FormatException('GitHub Release 数据无效或不是稳定版。');
    }
    String? apkUrl;
    for (final asset in assets) {
      if (asset is! Map || asset['name'] is! String) {
        throw const FormatException('GitHub Release 资源数据无效。');
      }
      if ((asset['name'] as String).toLowerCase().endsWith('.apk')) {
        final url = asset['browser_download_url'];
        if (url is! String || !_validApk(Uri.parse(url), tag)) {
          throw const FormatException('GitHub APK 地址不可信。');
        }
        apkUrl ??= url;
      }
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

  static const manualReleaseUrl =
      'https://github.com/lyqlikai/yaojing-dajia/releases/latest';
  static const _repo = '/lyqlikai/yaojing-dajia';
  static final _stableVersion = RegExp(r'^v?\d+\.\d+\.\d+$');

  // Do not follow arbitrary redirects or scrape arbitrary download hosts.
  Future<YaojingReleaseInfo> _checkWeb(String currentVersion) async {
    final latest = await _get(Uri.parse(manualReleaseUrl), '网页', status: 302);
    final location = latest.headers['location'];
    if (location == null) {
      throw const FormatException('GitHub 备用页面未返回最新版本。');
    }
    final releaseUri = Uri.parse(manualReleaseUrl).resolve(location);
    final tag = releaseUri.pathSegments.isEmpty
        ? ''
        : releaseUri.pathSegments.last;
    if (!_validRelease(releaseUri, tag)) {
      throw const FormatException('GitHub 备用版本地址无效。');
    }
    final assetsUri = Uri.https(
      'github.com',
      '$_repo/releases/expanded_assets/$tag',
    );
    final assets = await _get(assetsUri, '资源');
    final links = html.parse(assets.body).querySelectorAll('a[href]');
    for (final link in links) {
      final uri = assetsUri.resolve(link.attributes['href']!);
      if (_validApk(uri, tag)) {
        return YaojingReleaseInfo(
          tagName: tag,
          name: tag,
          releaseUrl: releaseUri.toString(),
          downloadUrl: uri.toString(),
          isNewer: _compareVersions(tag, currentVersion) > 0,
        );
      }
    }
    throw const FormatException('GitHub 备用页面缺少可信 APK。');
  }

  Future<http.Response> _get(Uri uri, String source, {int status = 200}) async {
    if (_closed) throw const _RouteException('更新检查已取消');
    final cooldown = _cooldowns[uri.host];
    if (cooldown != null && clock.now().isBefore(cooldown.until)) {
      throw _RouteException(
        '${cooldown.reason}；请在 ${cooldown.until.toUtc().toIso8601String()} 后重试',
      );
    }
    final abort = Completer<void>();
    _activeRequests.add(abort);
    try {
      return await (() async {
        final request =
            http.AbortableRequest('GET', uri, abortTrigger: abort.future)
              ..followRedirects = false
              ..headers.addAll({
                'accept': uri.host == 'api.github.com'
                    ? 'application/vnd.github+json'
                    : 'text/html',
                'user-agent': 'YaojingDajia-Android',
              });
        final streamed = await _client.send(request);
        if (abort.isCompleted) throw TimeoutException('Request cancelled');
        if (streamed.statusCode != status) {
          // Deliberately do not render or log upstream bodies or arbitrary URLs.
          // Only recognize rate-limit message patterns in small JSON bodies.
          // Never include the upstream message, proxy HTML or arbitrary headers.
          final headers = streamed.headers;
          var bodyLimited = false;
          if ((headers['content-type'] ?? '').contains('application/json')) {
            bodyLimited = await _rateLimitBody(streamed.stream).timeout(
              const Duration(milliseconds: 500),
              onTimeout: () {
                if (!abort.isCompleted) abort.complete();
                return false;
              },
            );
          } else {
            await streamed.stream.listen((_) {}).cancel();
          }
          final limited =
              streamed.statusCode == 429 ||
              (streamed.statusCode == 403 &&
                  (bodyLimited ||
                      headers['x-ratelimit-remaining'] == '0' ||
                      headers.containsKey('retry-after')));
          final reason = StringBuffer('$source HTTP ${streamed.statusCode}');
          if (limited) {
            reason.write(' · 请求限流');
          } else if (streamed.statusCode == 403) {
            reason.write(' · 拒绝访问（GitHub 或代理/网关，原因未确认）');
          } else if (streamed.statusCode >= 500) {
            reason.write(' · 上游服务暂时不可用');
          }
          for (final key in ['x-ratelimit-remaining', 'x-ratelimit-reset']) {
            final value = headers[key];
            if (value != null && RegExp(r'^\d{1,12}$').hasMatch(value)) {
              reason.write(' · $key=$value');
            }
          }
          final id = headers['x-github-request-id'];
          if (id != null && RegExp(r'^[A-Za-z0-9:-]{1,80}$').hasMatch(id)) {
            reason.write(' · request-id=$id');
          }
          final now = clock.now();
          var until = now.add(
            Duration(
              seconds: streamed.statusCode == 403 || streamed.statusCode == 429
                  ? 60
                  : 15,
            ),
          );
          final retry = headers['retry-after'];
          if (retry != null) {
            DateTime? retryAt;
            final seconds = int.tryParse(retry);
            if (seconds != null && seconds >= 0 && seconds <= 604800) {
              retryAt = now.add(Duration(seconds: seconds));
            } else {
              try {
                retryAt = parseHttpDate(retry);
              } on FormatException {
                /* Ignore invalid header. */
              }
            }
            if (retryAt != null && retryAt.isAfter(until)) until = retryAt;
          }
          if (limited) {
            final reset = int.tryParse(headers['x-ratelimit-reset'] ?? '');
            if (reset != null && reset >= 0 && reset <= 8640000000000) {
              final resetAt = DateTime.fromMillisecondsSinceEpoch(
                reset * 1000,
                isUtc: true,
              );
              if (resetAt.isAfter(until)) until = resetAt;
            }
          }
          _cooldowns[uri.host] = (until: until, reason: reason.toString());
          throw _RouteException(reason.toString());
        }
        final bytes = <int>[];
        await for (final chunk in streamed.stream) {
          if (bytes.length + chunk.length > 1024 * 1024) {
            throw const FormatException('Release 响应过大。');
          }
          bytes.addAll(chunk);
        }
        return http.Response.bytes(
          bytes,
          streamed.statusCode,
          headers: streamed.headers,
        );
      })().timeout(
        _requestTimeout,
        onTimeout: () {
          if (!abort.isCompleted) abort.complete();
          throw TimeoutException('Release request timed out');
        },
      );
    } on _RouteException {
      rethrow;
    } on Exception catch (error) {
      final reason = _diagnostic(source, error);
      _cooldowns[uri.host] = (
        until: clock.now().add(const Duration(seconds: 15)),
        reason: reason,
      );
      rethrow;
    } finally {
      _activeRequests.remove(abort);
    }
  }

  static Future<bool> _rateLimitBody(Stream<List<int>> stream) async {
    final bytes = <int>[];
    try {
      await for (final chunk in stream) {
        if (bytes.length + chunk.length > 4096) return false;
        bytes.addAll(chunk);
      }
      final payload = jsonDecode(utf8.decode(bytes));
      final message = payload is Map ? payload['message'] : null;
      return message is String &&
          RegExp(
            r'rate limit|abuse detection',
            caseSensitive: false,
          ).hasMatch(message);
    } on Exception {
      return false;
    }
  }

  void _abortRequests() {
    for (final abort in _activeRequests) {
      if (!abort.isCompleted) abort.complete();
    }
  }

  static String _diagnostic(String source, Object error) {
    if (error is _RouteException) return error.message;
    if (error is TimeoutException) return '$source 连接或读取超时';
    if (error is FormatException) return '$source 返回的版本或资源数据无效';
    return '$source 网络连接失败（请检查网络、代理或 TLS）';
  }

  static bool _validRelease(Uri uri, String tag) =>
      _trusted(uri) &&
      _stableVersion.hasMatch(tag) &&
      uri.path == '$_repo/releases/tag/$tag';

  static bool _trusted(Uri uri) =>
      uri.scheme == 'https' &&
      uri.host == 'github.com' &&
      uri.userInfo.isEmpty &&
      !uri.hasPort &&
      !uri.hasQuery &&
      !uri.hasFragment;

  static bool _validApk(Uri uri, String tag) =>
      _trusted(uri) &&
      uri.pathSegments.length == 6 &&
      uri.path.startsWith('$_repo/releases/download/$tag/') &&
      uri.pathSegments.last.toLowerCase().endsWith('.apk') &&
      !uri.pathSegments.last.contains('/');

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

  void close() {
    _closed = true;
    _abortRequests();
    _client.close();
  }
}

class _RouteException implements Exception {
  const _RouteException(this.message);
  final String message;
}
