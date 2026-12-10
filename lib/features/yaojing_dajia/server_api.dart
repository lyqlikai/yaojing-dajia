import 'dart:async';
import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class YaojingApiException implements Exception {
  const YaojingApiException(this.statusCode, this.message);
  final int statusCode;
  final String message;
  @override
  String toString() => message;
}

enum ReasoningEffort { providerDefault, off, minimal, low, medium, high }

/// Optional per-request generation controls. Null means use the provider default.
class LlmGenerationOptions {
  const LlmGenerationOptions({
    this.temperature,
    this.topP,
    this.maxTokens,
    this.frequencyPenalty,
    this.presencePenalty,
    this.reasoningEffort,
  });

  final double? temperature;
  final double? topP;
  final int? maxTokens;
  final double? frequencyPenalty;
  final double? presencePenalty;
  final ReasoningEffort? reasoningEffort;

  void validate() {
    void check(
      String name,
      num? value,
      num minimum,
      num maximum, {
      bool integer = false,
    }) {
      if (value == null) return;
      if (!value.isFinite ||
          value < minimum ||
          value > maximum ||
          (integer && value % 1 != 0)) {
        throw FormatException('Invalid $name value.');
      }
    }

    check('temperature', temperature, 0, 2);
    check('top_p', topP, 0, 1);
    check('max_tokens', maxTokens, 1, 128000, integer: true);
    check('frequency_penalty', frequencyPenalty, -2, 2);
    check('presence_penalty', presencePenalty, -2, 2);
  }

  Map<String, dynamic> toJson() {
    validate();
    return {
      if (temperature != null) 'temperature': temperature,
      if (topP != null) 'top_p': topP,
      if (maxTokens != null) 'max_tokens': maxTokens,
      if (frequencyPenalty != null) 'frequency_penalty': frequencyPenalty,
      if (presencePenalty != null) 'presence_penalty': presencePenalty,
      if (reasoningEffort != null &&
          reasoningEffort != ReasoningEffort.providerDefault)
        'reasoning_effort': reasoningEffort!.name,
    };
  }

  factory LlmGenerationOptions.fromJson(Map<String, dynamic> json) =>
      LlmGenerationOptions(
        temperature: (json['temperature'] as num?)?.toDouble(),
        topP: (json['top_p'] as num?)?.toDouble(),
        maxTokens: (json['max_tokens'] as num?)?.toInt(),
        frequencyPenalty: (json['frequency_penalty'] as num?)?.toDouble(),
        presencePenalty: (json['presence_penalty'] as num?)?.toDouble(),
        reasoningEffort: ReasoningEffort.values
            .asNameMap()[json['reasoning_effort']],
      );

  @override
  bool operator ==(Object other) =>
      other is LlmGenerationOptions &&
      other.temperature == temperature &&
      other.topP == topP &&
      other.maxTokens == maxTokens &&
      other.frequencyPenalty == frequencyPenalty &&
      other.presencePenalty == presencePenalty &&
      other.reasoningEffort == reasoningEffort;

  @override
  int get hashCode => Object.hash(
    temperature,
    topP,
    maxTokens,
    frequencyPenalty,
    presencePenalty,
    reasoningEffort,
  );
}

class LlmModelGeneration {
  const LlmModelGeneration({
    required this.modelId,
    required this.dialect,
    required this.parameters,
    this.supportedReasoningEfforts = const [],
  });

  final String modelId;
  final String? dialect;
  final LlmGenerationOptions parameters;
  final List<String> supportedReasoningEfforts;

  factory LlmModelGeneration.fromJson(Map<String, dynamic> json) {
    final capabilities = json['capabilities'];
    final rawEfforts = capabilities is Map
        ? capabilities['reasoning_efforts']
        : json['supportedReasoningEfforts'];
    return LlmModelGeneration(
      modelId: json['modelId']?.toString() ?? '',
      dialect: json['dialect']?.toString(),
      parameters: LlmGenerationOptions.fromJson(
        json['parameters'] is Map
            ? Map<String, dynamic>.from(json['parameters'] as Map)
            : const {},
      ),
      supportedReasoningEfforts: rawEfforts is List
          ? rawEfforts.whereType<String>().toList(growable: false)
          : const [],
    );
  }

  Map<String, dynamic> toJson() => {
    'modelId': modelId,
    if (dialect != null) 'dialect': dialect,
    'parameters': parameters.toJson(),
  };
}

class LlmPromptTemplate {
  const LlmPromptTemplate({
    required this.id,
    required this.name,
    required this.description,
    required this.modelPatterns,
    required this.family,
    required this.sourceLicense,
    required this.content,
    this.matched,
    this.category = '',
    this.specificity = '',
  });

  final String id;
  final String name;
  final String description;
  final List<String> modelPatterns;
  final String family;
  final String sourceLicense;
  final String content;
  final String? matched;
  final String category;
  final String specificity;

  factory LlmPromptTemplate.fromJson(Map<String, dynamic> json) =>
      LlmPromptTemplate(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        description: json['description']?.toString() ?? '',
        modelPatterns: json['modelPatterns'] is List
            ? (json['modelPatterns'] as List).whereType<String>().toList()
            : const [],
        family: json['family']?.toString() ?? '',
        sourceLicense: json['sourceLicense']?.toString() ?? '',
        content: json['content']?.toString() ?? '',
        matched: json['matched']?.toString(),
        category: json['category']?.toString() ?? '',
        specificity: json['specificity']?.toString() ?? '',
      );

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'description': description,
    'modelPatterns': modelPatterns,
    'family': family,
    'sourceLicense': sourceLicense,
    'content': content,
    if (matched != null) 'matched': matched,
    'category': category,
    'specificity': specificity,
  };

  bool matchesModel(String modelId) {
    if (modelPatterns.isEmpty) return true;
    final candidate = modelId.toLowerCase();
    return modelPatterns.any((pattern) {
      final value = pattern.toLowerCase();
      if (value == '*') return true;
      if (!value.contains('*')) return value == candidate;
      final parts = value.split('*');
      var offset = 0;
      for (var i = 0; i < parts.length; i++) {
        final part = parts[i];
        final index = candidate.indexOf(part, offset);
        if (index < 0 || (i == 0 && index != 0)) return false;
        offset = index + part.length;
      }
      return parts.last.isEmpty || candidate.endsWith(parts.last);
    });
  }
}

class YaojingServerApi {
  YaojingServerApi({http.Client? client, FlutterSecureStorage? storage})
    : _client = client ?? http.Client(),
      _storage = storage ?? const FlutterSecureStorage();

  static const _serverKey = 'yaojing.server_url';
  static const _tokenKey = 'yaojing.session_token';
  final http.Client _client;
  final FlutterSecureStorage _storage;
  String? _baseUrl;
  String? _token;

  String? get baseUrl => _baseUrl;
  bool get isAuthenticated => _token?.isNotEmpty ?? false;

  Future<void> load() async {
    final preferences = await SharedPreferences.getInstance();
    _baseUrl = preferences.getString(_serverKey);
    _token = await _storage.read(key: _tokenKey);
  }

  Future<void> setServerUrl(String value) async {
    final uri = Uri.tryParse(value.trim());
    if (uri == null || !uri.hasAuthority || uri.host.isEmpty) {
      throw const FormatException('请输入有效的服务器地址。');
    }
    final localHost = const {
      'localhost',
      '127.0.0.1',
      '::1',
    }.contains(uri.host);
    if (uri.scheme != 'https' && !(localHost && uri.scheme == 'http')) {
      throw const FormatException('服务器必须使用 HTTPS（本机测试可用 localhost）。');
    }
    if (uri.userInfo.isNotEmpty || uri.hasQuery || uri.hasFragment) {
      throw const FormatException('服务器地址不能包含账号、查询参数或片段。');
    }
    final normalized = uri
        .replace(path: uri.path.replaceFirst(RegExp(r'/+$'), ''))
        .toString()
        .replaceFirst(RegExp(r'/+$'), '');
    final preferences = await SharedPreferences.getInstance();
    await preferences.setString(_serverKey, normalized);
    _baseUrl = normalized;
    _token = null;
    await _storage.delete(key: _tokenKey);
  }

  Uri _uri(String path) {
    final base = _baseUrl;
    if (base == null || base.isEmpty) throw const FormatException('请先设置服务器地址。');
    return Uri.parse('$base/api/v1$path');
  }

  Map<String, String> _headers({bool authenticated = true}) => {
    'accept': 'application/json',
    'content-type': 'application/json',
    if (authenticated && _token != null) 'authorization': 'Bearer $_token',
  };

  Future<Map<String, dynamic>> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    bool authenticated = true,
    Map<String, String> headers = const {},
  }) async {
    final uri = _uri(path);
    final request = http.Request(method, uri)
      ..headers.addAll({..._headers(authenticated: authenticated), ...headers});
    if (body != null) request.body = jsonEncode(body);
    final response = await http.Response.fromStream(
      await _client.send(request).timeout(const Duration(seconds: 30)),
    );
    dynamic decoded;
    try {
      decoded = response.body.isEmpty
          ? <String, dynamic>{}
          : jsonDecode(response.body);
    } on FormatException {
      if (response.statusCode >= 200 && response.statusCode < 300) rethrow;
    }
    final payload = decoded is Map<String, dynamic>
        ? decoded
        : <String, dynamic>{};
    if (response.statusCode >= 200 &&
        response.statusCode < 300 &&
        decoded is! Map<String, dynamic>) {
      throw const FormatException('服务器返回了无效的数据格式。');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw YaojingApiException(
        response.statusCode,
        payload['message']?.toString() ??
            payload['error']?.toString() ??
            '服务器请求失败（${response.statusCode}）。',
      );
    }
    return payload;
  }

  Future<Map<String, dynamic>> get(String path) => _send('GET', path);
  Future<Map<String, dynamic>> getModelGeneration(String profilePath) =>
      get('$profilePath/model-generation');
  Future<Map<String, dynamic>> saveModelGeneration(
    String profilePath,
    LlmModelGeneration settings,
  ) => put('$profilePath/model-generation', settings.toJson());
  Future<List<LlmPromptTemplate>> getPromptTemplates({String? model}) async {
    final query = model == null
        ? ''
        : '?${Uri(queryParameters: {'model': model}).query}';
    final result = await get('/llm-prompt-templates$query');
    final items = result['items'];
    if (items is! List) {
      throw const FormatException('服务器返回了无效的模板列表。');
    }
    return items
        .whereType<Map>()
        .map(
          (item) => LlmPromptTemplate.fromJson(Map<String, dynamic>.from(item)),
        )
        .toList(growable: false);
  }

  Future<http.Response> getBytes(String path) async {
    final response = await http.Response.fromStream(
      await _client
          .send(
            http.Request('GET', _uri(path))
              ..followRedirects = false
              ..headers.addAll({
                'accept': '*/*',
                if (_token != null) 'authorization': 'Bearer $_token',
              }),
          )
          .timeout(const Duration(seconds: 30)),
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw YaojingApiException(
        response.statusCode,
        '媒体请求失败（${response.statusCode}）。',
      );
    }
    return response;
  }

  Future<Map<String, dynamic>> post(
    String path,
    Map<String, dynamic> body, {
    Map<String, String> headers = const {},
  }) => _send('POST', path, body: body, headers: headers);
  Future<Map<String, dynamic>> put(String path, Map<String, dynamic> body) =>
      _send('PUT', path, body: body);
  Future<Map<String, dynamic>> delete(String path) => _send('DELETE', path);

  Future<Map<String, dynamic>> setup({
    required String setupToken,
    required String username,
    required String password,
  }) async {
    final result = await _send(
      'POST',
      '/setup',
      authenticated: false,
      body: {
        'setupToken': setupToken,
        'username': username,
        'password': password,
      },
    );
    await _saveToken(result['accessToken']?.toString());
    return result;
  }

  Future<Map<String, dynamic>> login({
    required String username,
    required String password,
  }) async {
    final result = await _send(
      'POST',
      '/auth/login',
      authenticated: false,
      body: {'username': username, 'password': password},
    );
    await _saveToken(result['accessToken']?.toString());
    return result;
  }

  Future<void> _saveToken(String? token) async {
    if (token == null || token.isEmpty) {
      throw const FormatException('服务器没有返回有效的登录会话。');
    }
    _token = token;
    await _storage.write(key: _tokenKey, value: token);
  }

  Future<void> logout() async {
    try {
      await _send('POST', '/auth/logout', body: const {});
    } on YaojingApiException catch (error) {
      if (error.statusCode != 401) rethrow;
    } finally {
      _token = null;
      await _storage.delete(key: _tokenKey);
    }
  }

  Stream<Map<String, dynamic>> sendMessage({
    required String conversationId,
    required String content,
    String? speakerId,
  }) async* {
    final request =
        http.Request('POST', _uri('/conversations/$conversationId/messages'))
          ..headers.addAll({..._headers(), 'accept': 'text/event-stream'})
          ..body = jsonEncode({
            'content': content,
            if (speakerId != null) 'speakerId': speakerId,
          });
    final response = await _client
        .send(request)
        .timeout(const Duration(seconds: 30));
    if (response.statusCode != 200) {
      final text = await response.stream.bytesToString();
      dynamic payload;
      try {
        payload = text.isEmpty ? <String, dynamic>{} : jsonDecode(text);
      } on FormatException {
        // Gateway errors may be HTML; the HTTP status remains authoritative.
      }
      throw YaojingApiException(
        response.statusCode,
        payload is Map ? payload['message']?.toString() ?? '发送失败。' : '发送失败。',
      );
    }
    await for (final line
        in response.stream
            .transform(utf8.decoder)
            .transform(const LineSplitter())) {
      if (!line.startsWith('data:')) continue;
      final raw = line.substring(5).trim();
      if (raw.isEmpty) continue;
      final event = jsonDecode(raw);
      if (event is Map<String, dynamic>) yield event;
    }
  }

  void close() => _client.close();
}
