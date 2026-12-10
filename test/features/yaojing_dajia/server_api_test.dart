import 'dart:convert';

import 'package:Kelivo/features/yaojing_dajia/server_api.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
          (_) async => null,
        );
  });

  test('private bytes reject redirects without forwarding a session', () async {
    final api = YaojingServerApi(
      client: MockClient((request) async {
        expect(request.followRedirects, isFalse);
        return http.Response(
          '',
          302,
          headers: {'location': 'https://other.example'},
        );
      }),
    );
    addTearDown(api.close);
    await api.setServerUrl('https://example.com');
    await expectLater(
      api.getBytes('/media/test'),
      throwsA(isA<YaojingApiException>()),
    );
  });
  test(
    'server errors with HTML retain HTTP status instead of JSON parse errors',
    () async {
      final api = YaojingServerApi(
        client: MockClient(
          (_) async => http.Response('<html>gateway unavailable</html>', 502),
        ),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await expectLater(
        api.get('/me'),
        throwsA(
          isA<YaojingApiException>().having((e) => e.statusCode, 'status', 502),
        ),
      );
    },
  );

  test('streaming HTML errors preserve gateway HTTP status', () async {
    final api = YaojingServerApi(
      client: MockClient(
        (_) async => http.Response('<html>bad gateway</html>', 502),
      ),
    );
    addTearDown(api.close);
    await api.setServerUrl('https://example.com');
    await expectLater(
      api.sendMessage(conversationId: 'test', content: 'hello').toList(),
      throwsA(
        isA<YaojingApiException>().having((e) => e.statusCode, 'status', 502),
      ),
    );
  });

  test('expired remote session does not prevent local logout', () async {
    final api = YaojingServerApi(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/auth/login')) {
          return http.Response('{"accessToken":"test-session"}', 200);
        }
        return http.Response('{"error":"unauthorized"}', 401);
      }),
    );
    addTearDown(api.close);
    await api.setServerUrl('https://example.com');
    await api.login(username: 'tester', password: 'test-only-password');
    expect(api.isAuthenticated, isTrue);
    await api.logout();
    expect(api.isAuthenticated, isFalse);
  });

  test(
    'media requests attach idempotency keys and read private bytes',
    () async {
      final requests = <http.BaseRequest>[];
      final api = YaojingServerApi(
        client: MockClient((request) async {
          requests.add(request);
          if (request.url.path.endsWith('/auth/login')) {
            return http.Response('{"accessToken":"test-session"}', 200);
          }
          if (request.method == 'POST') {
            return http.Response('{"id":"task-1"}', 202);
          }
          return http.Response.bytes(
            [1, 2, 3],
            200,
            headers: {'content-type': 'image/png'},
          );
        }),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await api.login(username: 'tester', password: 'password');

      await api.post(
        '/media-tasks/images',
        {'prompt': 'a cat'},
        headers: {'Idempotency-Key': 'request-1'},
      );
      final bytes = await api.getBytes('/media/task-1');

      expect(requests[1].headers['idempotency-key'], 'request-1');
      expect(requests.last.headers['authorization'], 'Bearer test-session');
      expect(bytes.bodyBytes, [1, 2, 3]);
      expect(bytes.headers['content-type'], 'image/png');
    },
  );

  test('generation options encode optional zero and off values explicitly', () {
    const options = LlmGenerationOptions(
      temperature: 0,
      topP: null,
      maxTokens: 1,
      reasoningEffort: ReasoningEffort.off,
    );
    expect(options.toJson(), {
      'temperature': 0,
      'max_tokens': 1,
      'reasoning_effort': 'off',
    });
    expect(LlmGenerationOptions.fromJson(options.toJson()), options);
  });

  test('generation parameters reject values outside the server contract', () {
    expect(
      () => const LlmGenerationOptions(maxTokens: 0).toJson(),
      throwsFormatException,
    );
    expect(
      () => const LlmGenerationOptions(temperature: 2.1).toJson(),
      throwsFormatException,
    );
    expect(
      () => const LlmGenerationOptions(topP: 1.1).toJson(),
      throwsFormatException,
    );
  });

  test('generation options omit unset fields and tolerate unknown models', () {
    const options = LlmGenerationOptions();
    expect(options.toJson(), isEmpty);
    expect(LlmGenerationOptions.fromJson({'model': 'unknown'}), options);
  });

  test(
    'model generation options save independently using documented contract',
    () async {
      final requests = <http.Request>[];
      final api = YaojingServerApi(
        client: MockClient((request) async {
          requests.add(request);
          return http.Response(
            '{"modelId":"vendor/model","dialect":"openai-compatible","parameters":{"temperature":0,"reasoning_effort":"off"}}',
            200,
          );
        }),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await api.saveModelGeneration(
        '/llm-api-profiles/profile-1',
        const LlmModelGeneration(
          modelId: 'vendor/model',
          dialect: 'openai-compatible',
          parameters: LlmGenerationOptions(
            temperature: 0,
            reasoningEffort: ReasoningEffort.off,
          ),
        ),
      );
      expect(requests.single.method, 'PUT');
      expect(
        requests.single.url.path,
        '/api/v1/llm-api-profiles/profile-1/model-generation',
      );
      expect(jsonDecode(requests.single.body), {
        'modelId': 'vendor/model',
        'dialect': 'openai-compatible',
        'parameters': {'temperature': 0, 'reasoning_effort': 'off'},
      });
    },
  );

  test('generation API codecs keep zero and off distinct from defaults', () {
    final model = LlmModelGeneration.fromJson({
      'modelId': 'unknown-model',
      'dialect': 'openai-compatible',
      'parameters': {'temperature': 0, 'reasoning_effort': 'off'},
    });
    expect(model.parameters.temperature, 0);
    expect(model.parameters.reasoningEffort, ReasoningEffort.off);
    expect(model.supportedReasoningEfforts, isEmpty);
    expect(model.toJson()['parameters'], {
      'temperature': 0,
      'reasoning_effort': 'off',
    });
  });

  test(
    'template requests encode model queries and retain server ordering',
    () async {
      final requests = <http.Request>[];
      final payloads = [
        for (final matched in ['model', 'provider', 'universal'])
          {
            'id': matched,
            'name': matched,
            'description': 'Server recommendation',
            'modelPatterns': <String>[],
            'family': 'conversation',
            'matched': matched,
            'category': 'chat',
            'specificity': matched,
            'sourceLicense': 'MIT',
            'content': 'Original text\n<$matched>',
          },
      ];
      final api = YaojingServerApi(
        client: MockClient((request) async {
          requests.add(request);
          return http.Response(jsonEncode({'items': payloads}), 200);
        }),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      const model = 'vendor/model +?&中文';
      final templates = await api.getPromptTemplates(model: model);
      expect(requests, hasLength(1));
      expect(requests.single.method, 'GET');
      expect(requests.single.url.path, '/api/v1/llm-prompt-templates');
      expect(requests.single.url.queryParameters, {'model': model});
      expect(templates.map((template) => template.toJson()).toList(), payloads);
      expect(templates.map((template) => template.matched), [
        'model',
        'provider',
        'universal',
      ]);
      await api.getPromptTemplates();
      expect(requests, hasLength(2));
      expect(requests.last.url.hasQuery, isFalse);
    },
  );

  test('prompt template codecs preserve server recommendation metadata', () {
    final payload = <String, dynamic>{
      'id': 'recommended',
      'name': 'Recommended',
      'description': 'Server ranked',
      'modelPatterns': ['vendor/*'],
      'family': 'vendor',
      'matched': 'provider',
      'category': 'chat',
      'specificity': 'provider',
      'sourceLicense': 'MIT',
      'content': '<plain-text>\nKeep original content.',
    };
    expect(LlmPromptTemplate.fromJson(payload).toJson(), payload);
  });

  test('prompt templates match explicit model patterns only', () {
    final template = LlmPromptTemplate.fromJson({
      'id': 'neutral',
      'name': 'Neutral',
      'description': 'Generic style',
      'modelPatterns': ['provider/*-chat', 'other/exact'],
      'family': 'general',
      'sourceLicense': 'CC0',
      'content': 'Use clear language.',
    });
    expect(template.matchesModel('provider/model-chat'), isTrue);
    expect(template.matchesModel('provider/model-reasoner'), isFalse);
    expect(template.matchesModel('other/exact'), isTrue);
  });

  test(
    'successful non-object responses are rejected rather than silently accepted',
    () async {
      final api = YaojingServerApi(
        client: MockClient((_) async => http.Response('[]', 200)),
      );
      addTearDown(api.close);
      await api.setServerUrl('https://example.com');
      await expectLater(api.get('/me'), throwsA(isA<FormatException>()));
    },
  );
}
