import 'dart:convert';
import 'package:flutter/material.dart';
import 'server_api.dart';

List<Map<String, dynamic>> _rows(dynamic value) => value is List
    ? value.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
    : [];

/// In-page panes retain their own drafts; no configuration action pushes a route.
class SettingsWorkspace extends StatefulWidget {
  const SettingsWorkspace({
    super.key,
    required this.api,
    required this.onLogout,
    this.about,
  });
  final YaojingServerApi api;
  final Future<void> Function() onLogout;
  final Widget? about;
  @override
  State<SettingsWorkspace> createState() => _SettingsWorkspaceState();
}

class _SettingsWorkspaceState extends State<SettingsWorkspace> {
  List<Map<String, dynamic>> _profiles = [], _media = [];
  final Map<String, Widget> _panes = {};
  final Map<String, String> _profilePaneIds = {};
  int _newSerial = 0;
  String? _newDraft;
  String _section = '模型', _selected = '';
  String? _error;
  bool _loading = true;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final profiles = await widget.api.get('/llm-api-profiles');
      final media = await widget.api.get('/media-configs');
      if (!mounted) return;
      setState(() {
        _profiles = _rows(profiles['items']);
        _media = _rows(media['items']);
        _loading = false;
        _error = null;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = '配置加载失败，请重试。';
        });
      }
    }
  }

  void _select(String requested, Map<String, dynamic>? profile) {
    final id = profile == null
        ? (_newDraft ??= 'new-${++_newSerial}')
        : (_profilePaneIds[requested] ?? requested);
    setState(() {
      _selected = id;
      _panes.putIfAbsent(
        id,
        () => _ProfilePane(
          key: ValueKey(id),
          api: widget.api,
          profile: profile,
          onSaved: (saved) {
            if (!mounted) return;
            setState(() {
              final i = _profiles.indexWhere((p) => p['id'] == saved['id']);
              if (i < 0) {
                _profiles.add(saved);
              } else {
                _profiles[i] = saved;
              }
              _profilePaneIds[saved['id'].toString()] = id;
              if (_newDraft == id) _newDraft = null;
            });
          },
        ),
      );
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('设置')),
    body: SafeArea(
      top: false,
      child: Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 860),
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : SingleChildScrollView(
                  keyboardDismissBehavior:
                      ScrollViewKeyboardDismissBehavior.onDrag,
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        '服务与设置',
                        style: Theme.of(context).textTheme.headlineSmall,
                      ),
                      const SizedBox(height: 8),
                      const Text('连接、模型和提示词在此完成。切换分区保留未保存的草稿。'),
                      const SizedBox(height: 16),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final s in ['模型', '媒体服务配置', '账户与关于'])
                            ChoiceChip(
                              label: Text(s),
                              selected: _section == s,
                              onSelected: (_) => setState(() => _section = s),
                            ),
                        ],
                      ),
                      const SizedBox(height: 20),
                      if (_error != null) ...[
                        Text(
                          _error!,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                        TextButton(onPressed: _load, child: const Text('重试')),
                      ],
                      Offstage(
                        offstage: _section != '模型',
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              'LLM API 配置',
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                            const SizedBox(height: 8),
                            const Text('密钥只保存在服务器端 · 每个 API 与模型的提示词互相独立'),
                            const SizedBox(height: 12),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                for (final p in _profiles)
                                  ChoiceChip(
                                    label: Text(p['name']?.toString() ?? '未命名'),
                                    selected:
                                        _selected ==
                                        (_profilePaneIds[p['id']] ?? p['id']),
                                    onSelected: (_) =>
                                        _select(p['id'].toString(), p),
                                  ),
                                ActionChip(
                                  avatar: const Icon(Icons.add, size: 18),
                                  label: const Text('新增 LLM API'),
                                  onPressed: () => _select('new', null),
                                ),
                              ],
                            ),
                            if (_profiles.isEmpty && _selected.isEmpty)
                              const Padding(
                                padding: EdgeInsets.symmetric(vertical: 24),
                                child: Text('还没有模型配置。新增 API 后，在同页选择模型和编写提示词。'),
                              ),
                            for (final entry in _panes.entries)
                              Offstage(
                                key: ValueKey(entry.key),
                                offstage: _selected != entry.key,
                                child: entry.value,
                              ),
                          ],
                        ),
                      ),
                      Offstage(
                        offstage: _section != '媒体服务配置',
                        child: Column(
                          children: [
                            for (final provider in ['latent', 'mimo'])
                              _MediaPane(
                                key: ValueKey('media-$provider-$_loading'),
                                api: widget.api,
                                config: _media.firstWhere(
                                  (m) => m['provider'] == provider,
                                  orElse: () => {'provider': provider},
                                ),
                              ),
                          ],
                        ),
                      ),
                      if (_section == '账户与关于') ...[
                        ListTile(
                          leading: const Icon(Icons.dns_outlined),
                          title: const Text('服务器'),
                          subtitle: Text(widget.api.baseUrl ?? '未设置'),
                        ),
                        if (widget.about != null) widget.about!,
                        OutlinedButton.icon(
                          onPressed: widget.onLogout,
                          icon: const Icon(Icons.logout),
                          label: const Text('退出登录'),
                        ),
                      ],
                    ],
                  ),
                ),
        ),
      ),
    ),
  );
}

class _ProfilePane extends StatefulWidget {
  const _ProfilePane({
    super.key,
    required this.api,
    required this.profile,
    required this.onSaved,
  });
  final YaojingServerApi api;
  final Map<String, dynamic>? profile;
  final ValueChanged<Map<String, dynamic>> onSaved;
  @override
  State<_ProfilePane> createState() => _ProfilePaneState();
}

class _PromptDraft {
  _PromptDraft(Map<String, dynamic>? item)
    : enabled = item?['enabled'] == true,
      text = TextEditingController(text: item?['prompt']?.toString() ?? ''),
      parameters = Map<String, dynamic>.from(
        item?['parameters'] is Map ? item!['parameters'] as Map : const {},
      ),
      dialect = item?['dialect']?.toString(),
      supportedReasoningEfforts = item?['supportedReasoningEfforts'] is List
          ? (item!['supportedReasoningEfforts'] as List)
                .whereType<String>()
                .toList()
          : <String>[];
  bool enabled;
  final TextEditingController text;
  final Map<String, dynamic> parameters;
  String? dialect;
  List<String> supportedReasoningEfforts;
  LlmGenerationOptions get generationOptions =>
      LlmGenerationOptions.fromJson(parameters);
  set generationOptions(LlmGenerationOptions value) {
    parameters
      ..clear()
      ..addAll(value.toJson());
  }
}

class _ProfilePaneState extends State<_ProfilePane> {
  final _form = GlobalKey<FormState>();
  late Map<String, dynamic>? _saved = widget.profile == null
      ? null
      : {...widget.profile!};
  late final _name = TextEditingController(
    text: _saved?['name']?.toString() ?? '',
  );
  late final _url = TextEditingController(
    text: _saved?['baseUrl']?.toString() ?? 'https://',
  );
  late final _model = TextEditingController(
    text: _saved?['defaultModel']?.toString() ?? '',
  );
  late final _headers = TextEditingController(
    text: _saved?['customHeaders'] == null
        ? ''
        : jsonEncode(_saved!['customHeaders']),
  );
  final _key = TextEditingController();
  final _manual = TextEditingController();
  late String _dialect =
      (_saved?['dialect']?.toString().isNotEmpty ?? false)
      ? _saved!['dialect'].toString()
      : 'openai-compatible';
  final Map<String, TextEditingController> _parameterFields = {};
  final Map<String, _PromptDraft> _drafts = {};
  final Map<String, List<Map<String, dynamic>>> _templatesByModel = {};
  List<Map<String, dynamic>> _models = [], _prompts = [], _generation = [];
  String? _active, _error, _notice;
  String? _pendingTemplate;
  bool _saving = false, _discovering = false, _loadingPrompt = false;
  String get _path =>
      '/llm-api-profiles/${Uri.encodeComponent(_saved!['id'].toString())}';
  @override
  void initState() {
    super.initState();
    _manual.text = _model.text;
  }

  @override
  void dispose() {
    for (final c in [
      _name,
      _url,
      _model,
      _headers,
      _key,
      _manual,
      ..._parameterFields.values,
    ]) {
      c.dispose();
    }
    for (final d in _drafts.values) {
      d.text.dispose();
    }
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_saving) return;
    setState(() {
      _saving = true;
      _error = null;
      _notice = null;
    });
    try {
      await action();
    } catch (_) {
      if (mounted) setState(() => _error = '保存失败，草稿已保留。请检查连接后重试。');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    await _run(() async {
      final payload = <String, dynamic>{
        'name': _name.text.trim(),
        'baseUrl': _url.text.trim(),
        'defaultModel': _model.text.trim(),
        'dialect': _dialect,
        if (_headers.text.trim().isNotEmpty)
          'customHeaders': jsonDecode(_headers.text),
        if (_key.text.trim().isNotEmpty) 'apiKey': _key.text.trim(),
      };
      final result = _saved == null
          ? await widget.api.post('/llm-api-profiles', payload)
          : await widget.api.put(_path, payload);
      if (!mounted) return;
      setState(() {
        _saved = {...?_saved, ...payload, ...result}..remove('apiKey');
        _key.clear();
        _manual.text = _model.text;
        _notice = 'API 配置已保存';
      });
      widget.onSaved(_saved!);
    });
  }

  void _cancel() {
    setState(() {
      _name.text = _saved?['name']?.toString() ?? '';
      _url.text = _saved?['baseUrl']?.toString() ?? 'https://';
      _model.text = _saved?['defaultModel']?.toString() ?? '';
      _dialect =
          (_saved?['dialect']?.toString().isNotEmpty ?? false)
          ? _saved!['dialect'].toString()
          : 'openai-compatible';
      _headers.text = _saved?['customHeaders'] == null
          ? ''
          : jsonEncode(_saved!['customHeaders']);
      _key.clear();
      _error = null;
      _notice = '已撤销 API 草稿';
    });
  }

  Future<void> _discover() async {
    if (_saved == null || _discovering) return;
    setState(() {
      _discovering = true;
      _error = null;
    });
    try {
      final result = await widget.api.get('$_path/models');
      if (mounted) setState(() => _models = _rows(result['items']));
    } catch (_) {
      if (mounted) setState(() => _error = '获取模型失败，可重试或手动输入模型 ID。');
    } finally {
      if (mounted) setState(() => _discovering = false);
    }
  }

  Future<void> _selectModel(String model) async {
    final id = model.trim();
    if (id.isEmpty || _saved == null || _loadingPrompt || _saving) return;
    if (_drafts.containsKey(id)) {
      setState(() {
        _active = id;
        _pendingTemplate = null;
      });
      return;
    }
    setState(() {
      _loadingPrompt = true;
      _error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        widget.api.get('$_path/model-prompts'),
        widget.api.getModelGeneration(_path),
        widget.api.getPromptTemplates(model: id),
      ]);
      if (!mounted) return;
      setState(() {
        final promptItems = _rows(results[0]['items']);
        _prompts = promptItems;
        _generation = _rows(results[1]['items']);
        _templatesByModel[id] = (results[2] as List<LlmPromptTemplate>)
            .map((template) => template.toJson())
            .toList(growable: false);
        final item = promptItems.where((p) => p['modelId'] == id).firstOrNull;
        final generation = _generation
            .where((p) => p['modelId'] == id)
            .firstOrNull;
        _drafts[id] = _PromptDraft({
          ...?item,
          'parameters': generation?['parameters'] is Map
              ? generation!['parameters']
              : const {},
          'dialect': generation?['dialect'],
          'supportedReasoningEfforts': generation == null
              ? const []
              : LlmModelGeneration.fromJson(
                  generation,
                ).supportedReasoningEfforts,
        });
        _active = id;
        _pendingTemplate = null;
      });
    } catch (_) {
      if (mounted) setState(() => _error = '模型配置加载失败，请重新选择模型重试。已有草稿未覆盖。');
    } finally {
      if (mounted) setState(() => _loadingPrompt = false);
    }
  }

  Future<void> _savePrompt() async {
    final id = _active!, draft = _drafts[_active]!;
    final payload = <String, dynamic>{
      'modelId': id,
      'enabled': draft.enabled,
      'prompt': draft.text.text,
    };
    await _run(() async {
      await widget.api.put('$_path/model-prompts', payload);
      if (!mounted) return;
      setState(() {
        _prompts.removeWhere((p) => p['modelId'] == id);
        _prompts.add(payload);
        _notice = '模型提示词已保存';
      });
    });
  }

  Future<void> _saveGeneration(_PromptDraft draft) async {
    await _run(() async {
      await widget.api.saveModelGeneration(
        _path,
        LlmModelGeneration(
          modelId: _active!,
          dialect: draft.dialect!,
          parameters: draft.generationOptions,
        ),
      );
      if (mounted) setState(() => _notice = '模型生成参数已保存');
    });
  }

  Widget _generationEditor(_PromptDraft draft) {
    final options = draft.generationOptions;
    TextEditingController field(String key, num? value) =>
        _parameterFields.putIfAbsent(
          '$_active-$key',
          () => TextEditingController(text: value?.toString() ?? ''),
        );
    final numeric = <String, (String, num?)>{
      'temperature': ('温度（0–2）', options.temperature),
      'top_p': ('Top P（0–1）', options.topP),
      'max_tokens': ('最大输出 token（1–128000）', options.maxTokens),
      'frequency_penalty': ('频率惩罚（-2–2）', options.frequencyPenalty),
      'presence_penalty': ('存在惩罚（-2–2）', options.presencePenalty),
    };
    String? validateNumber(String key, String value) {
      if (value.trim().isEmpty) return null;
      final parsed = num.tryParse(value);
      if (parsed == null || !parsed.isFinite) return '请输入有限数字。';
      final limits = <String, (num, num)>{
        'temperature': (0, 2),
        'top_p': (0, 1),
        'max_tokens': (1, 128000),
        'frequency_penalty': (-2, 2),
        'presence_penalty': (-2, 2),
      }[key]!;
      if (parsed < limits.$1 || parsed > limits.$2) {
        return '请输入 ${limits.$1}–${limits.$2} 范围内的值。';
      }
      if (key == 'max_tokens' && parsed % 1 != 0) {
        return '最大输出 token 必须是整数。';
      }
      return null;
    }

    final dialect =
        const {'openai-compatible', 'deepseek', 'gemini'}.contains(draft.dialect)
        ? draft.dialect
        : null;
    final availableEfforts = draft.supportedReasoningEfforts
        .where(
          (effort) => const {
            'off',
            'minimal',
            'low',
            'medium',
            'high',
          }.contains(effort),
        )
        .toList(growable: false);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 20),
        DropdownButtonFormField<String>(
          key: ValueKey('generation-dialect-$_active'),
          initialValue: dialect,
          decoration: const InputDecoration(
            labelText: '参数方言',
            border: OutlineInputBorder(),
          ),
          items: const [
            DropdownMenuItem(
              value: 'openai-compatible',
              child: Text('OpenAI 兼容'),
            ),
            DropdownMenuItem(value: 'deepseek', child: Text('DeepSeek')),
            DropdownMenuItem(value: 'gemini', child: Text('Gemini 原生')),
          ],
          onChanged: _saving
              ? null
              : (value) => setState(() {
                  draft.dialect = value;
                  if (value == 'gemini') {
                    draft.parameters.remove('frequency_penalty');
                    draft.parameters.remove('presence_penalty');
                  }
                }),
        ),
        for (final entry in numeric.entries)
          if (!(draft.dialect == 'gemini' &&
              (entry.key == 'frequency_penalty' ||
                  entry.key == 'presence_penalty')))
          Padding(
            padding: const EdgeInsets.only(top: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(entry.value.$1),
                const SizedBox(height: 8),
                TextFormField(
                  key: ValueKey('generation-${entry.key}-$_active'),
                  enabled: !_saving,
                  controller: field(entry.key, entry.value.$2),
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  decoration: InputDecoration(
                    border: const OutlineInputBorder(),
                  ),
                  validator: (value) => validateNumber(entry.key, value ?? ''),
                  onChanged: (value) {
                    final n = num.tryParse(value);
                    final values = {...draft.parameters};
                    if (value.isEmpty || n == null) {
                      values.remove(entry.key);
                    } else {
                      if (n.isFinite) values[entry.key] = n;
                    }
                    setState(() {
                      draft.parameters
                        ..clear()
                        ..addAll(values);
                    });
                  },
                ),
              ],
            ),
          ),
        const SizedBox(height: 20),
        DropdownButtonFormField<String>(
          key: ValueKey('generation-reasoning-$_active'),
          initialValue: availableEfforts.contains(options.reasoningEffort?.name)
              ? options.reasoningEffort?.name
              : 'providerDefault',
          decoration: const InputDecoration(
            labelText: '推理强度（可选）',
            border: OutlineInputBorder(),
          ),
          items: [
            const DropdownMenuItem(
              value: 'providerDefault',
              child: Text('服务商默认'),
            ),
            for (final effort in ['off', 'minimal', 'low', 'medium', 'high'])
              if (availableEfforts.contains(effort))
                DropdownMenuItem(value: effort, child: Text(effort)),
          ],
          onChanged: _saving || availableEfforts.isEmpty
              ? null
              : (value) => setState(() {
                  final values = {...draft.parameters};
                  if (value == null || value == 'providerDefault') {
                    values.remove('reasoning_effort');
                  } else {
                    values['reasoning_effort'] = value;
                  }
                  draft.generationOptions = LlmGenerationOptions.fromJson(
                    values,
                  );
                }),
        ),
        if (availableEfforts.isEmpty) const Text('服务端未声明推理能力；强度选项不可用。'),
        if (draft.dialect == 'gemini')
          const Padding(
            padding: EdgeInsets.only(top: 8),
            child: Text('Gemini 原生格式会把推理强度映射为 thinkingBudget（Off = 0），并忽略 Frequency/Presence penalty。'),
          ),
        Align(
          alignment: Alignment.centerLeft,
          child: OutlinedButton(
            onPressed: _saving || dialect == null
                ? null
                : () {
                    for (final entry in numeric.entries) {
                      final error = validateNumber(
                        entry.key,
                        field(entry.key, entry.value.$2).text,
                      );
                      if (error != null) {
                        setState(() => _error = error);
                        return;
                      }
                    }
                    _saveGeneration(draft);
                  },
            child: const Text('保存生成参数'),
          ),
        ),
      ],
    );
  }

  Widget _templateSelector(_PromptDraft draft) {
    // The model-filtered endpoint owns matching and recommendation order.
    final candidates = _templatesByModel[_active] ?? const [];
    String label(Map<String, dynamic> item) {
      final name = item['name']?.toString() ?? '未命名模板';
      final recommendation = switch (item['matched']) {
        'model' => '模型推荐',
        'provider' => '服务商推荐',
        'universal' => '通用推荐',
        _ => null,
      };
      return recommendation == null ? name : '$name · $recommendation';
    }

    final selected = candidates
        .where((item) => item['id'] == _pendingTemplate)
        .firstOrNull;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        DropdownButtonFormField<String>(
          key: ValueKey('prompt-template-$_active'),
          isExpanded: true,
          decoration: const InputDecoration(
            labelText: '提示词模板',
            border: OutlineInputBorder(),
          ),
          items: [
            for (final item in candidates)
              DropdownMenuItem(
                value: item['id']?.toString(),
                child: Text(label(item), overflow: TextOverflow.ellipsis),
              ),
          ],
          onChanged: _saving
              ? null
              : (value) => setState(() => _pendingTemplate = value),
        ),
        if (candidates.isEmpty)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: Text('没有适用于此模型的安全模板。'),
          ),
        if (selected != null) ...[
          const SizedBox(height: 8),
          Text(selected['description']?.toString() ?? ''),
          if ((selected['sourceLicense']?.toString() ?? '').isNotEmpty)
            Text('来源许可：${selected['sourceLicense']}'),
          Container(
            constraints: const BoxConstraints(maxHeight: 160),
            margin: const EdgeInsets.only(top: 8),
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surfaceContainerHighest,
              borderRadius: BorderRadius.circular(8),
            ),
            child: SingleChildScrollView(
              child: SelectableText(selected['content']?.toString() ?? ''),
            ),
          ),
          if (draft.text.text.trim().isNotEmpty) ...[
            const SizedBox(height: 8),
            const Text('现有草稿有内容。替换前请确认；取消不会改动草稿。'),
            Wrap(
              spacing: 8,
              children: [
                TextButton(
                  onPressed: () => setState(() => _pendingTemplate = null),
                  child: const Text('保留现有草稿'),
                ),
                OutlinedButton(
                  onPressed: () => setState(() {
                    draft.text.text = selected['content']?.toString() ?? '';
                    _pendingTemplate = null;
                  }),
                  child: const Text('确认替换草稿'),
                ),
              ],
            ),
          ] else
            TextButton(
              onPressed: () => setState(() {
                draft.text.text = selected['content']?.toString() ?? '';
                _pendingTemplate = null;
              }),
              child: const Text('填入草稿'),
            ),
        ],
      ],
    );
  }

  Widget _field(
    String label,
    TextEditingController controller, {
    bool secret = false,
    String? helper,
    String? Function(String?)? validator,
    TextInputType? keyboard,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 16),
    child: TextFormField(
      controller: controller,
      enabled: !_saving,
      obscureText: secret,
      autocorrect: !secret,
      enableSuggestions: !secret,
      keyboardType: keyboard,
      decoration: InputDecoration(
        labelText: label,
        helperText: helper,
        helperMaxLines: 3,
        border: const OutlineInputBorder(),
      ),
      validator: validator,
    ),
  );
  @override
  Widget build(BuildContext context) {
    final draft = _drafts[_active];
    return Padding(
      padding: const EdgeInsets.only(top: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Form(
                key: _form,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      _saved == null ? '新增 LLM API' : '编辑 LLM API',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 20),
                    _field(
                      '配置名称',
                      _name,
                      validator: (v) => v!.trim().isEmpty ? '请输入配置名称' : null,
                    ),
                    _field(
                      'Base URL',
                      _url,
                      keyboard: TextInputType.url,
                      validator: (v) {
                        final u = Uri.tryParse(v ?? '');
                        return u?.scheme != 'https' || u!.host.isEmpty
                            ? '请输入 HTTPS 地址。'
                            : null;
                      },
                    ),
                    _field(
                      'API Key',
                      _key,
                      secret: true,
                      helper: _saved == null ? '仅发送至服务器' : '留空以保留当前密钥',
                      validator: (v) => _saved == null && v!.trim().isEmpty
                          ? '请输入 API Key'
                          : null,
                    ),
                    _field(
                      '自定义请求头（JSON）',
                      _headers,
                      helper: '留空保留服务器请求头；输入 {} 清空。请求头不会由服务器回传。',
                      validator: (v) {
                        try {
                          if (v == null || v.trim().isEmpty) return null;
                          final data = jsonDecode(v);
                          if (data is! Map ||
                              data.values.any((e) => e is! String)) {
                            return '请输入值为字符串的 JSON 对象';
                          }
                        } catch (_) {
                          return '请输入有效 JSON 对象';
                        }
                        return null;
                      },
                    ),
                    _field('默认模型 ID', _model),
                    DropdownButtonFormField<String>(
                      key: const ValueKey('profile-dialect'),
                      isExpanded: true,
                      initialValue: const {
                        'openai-compatible',
                        'deepseek',
                        'gemini',
                      }.contains(_dialect)
                          ? _dialect
                          : 'openai-compatible',
                      decoration: const InputDecoration(
                        labelText: '接口协议',
                      ),
                      items: const [
                        DropdownMenuItem(
                          value: 'openai-compatible',
                          child: Text(
                            'OpenAI 兼容',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        DropdownMenuItem(
                          value: 'deepseek',
                          child: Text(
                            'DeepSeek',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        DropdownMenuItem(
                          value: 'gemini',
                          child: Text(
                            'Gemini 原生',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                      onChanged: _saving
                          ? null
                          : (value) => setState(
                              () => _dialect = value ?? 'openai-compatible',
                            ),
                    ),
                    Padding(
                      padding: const EdgeInsets.only(top: 6, bottom: 12),
                      child: Text(
                        'Gemini 原生走 v1beta 接口；Base URL 填站点根址或带 /v1 均可。',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                    Wrap(
                      spacing: 12,
                      runSpacing: 8,
                      alignment: WrapAlignment.end,
                      children: [
                        TextButton(
                          onPressed: _saving ? null : _cancel,
                          child: const Text('取消'),
                        ),
                        FilledButton(
                          onPressed: _saving ? null : _save,
                          child: const Text('保存 API 配置'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 16),
          Text('模型与优先级提示词', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          if (_saved == null)
            const Text('先保存 API 配置，即可在此继续设置模型，无需打开其他页面。')
          else ...[
            const Text('获取模型列表仅在点击时执行；不会发送对话或产生文本模型调用。'),
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                onPressed: _discovering ? null : _discover,
                icon: const Icon(Icons.refresh),
                label: Text(_discovering ? '获取中…' : '获取模型列表'),
              ),
            ),
            if (_models.isNotEmpty)
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final m in _models)
                    ChoiceChip(
                      label: Text(m['id'].toString()),
                      selected: _active == m['id'],
                      onSelected: _saving || _loadingPrompt
                          ? null
                          : (_) => _selectModel(m['id'].toString()),
                    ),
                ],
              ),
            const SizedBox(height: 12),
            TextField(
              controller: _manual,
              decoration: const InputDecoration(
                labelText: '模型 ID（也可手动输入）',
                border: OutlineInputBorder(),
              ),
              onSubmitted: _selectModel,
            ),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: _loadingPrompt || _saving
                    ? null
                    : () => _selectModel(_manual.text),
                child: const Text('配置此模型'),
              ),
            ),
            if (_loadingPrompt) const LinearProgressIndicator(),
            if (draft != null) ...[
              const Divider(height: 32),
              Text(
                '${_saved!['name']} / $_active',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              const Text(
                '优先级系统提示词在此 API 与模型的每次文本调用中置于人设之前（含私聊、群聊及摘要）。不会修改人设或历史，也不代表可以覆盖服务商安全规则或其指令层级。',
              ),
              const SizedBox(height: 16),
              Text('生成参数（可选）', style: Theme.of(context).textTheme.titleSmall),
              const SizedBox(height: 4),
              const Text('留空使用服务商默认值；设置为 0 与留空不同。此处只保存本模型的参数，不会自动启用。'),
              _generationEditor(draft),
              const SizedBox(height: 16),
              Text(
                '提示词模板（仅填入草稿）',
                style: Theme.of(context).textTheme.titleSmall,
              ),
              const SizedBox(height: 4),
              const Text('模板仅填入草稿；不启用提示词，也不会自动保存。'),
              _templateSelector(draft),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('启用优先级系统提示词'),
                value: draft.enabled,
                onChanged: _saving
                    ? null
                    : (v) => setState(() => draft.enabled = v),
              ),
              TextField(
                controller: draft.text,
                enabled: !_saving,
                minLines: 5,
                maxLines: 16,
                maxLength: 40000,
                decoration: const InputDecoration(
                  labelText: '高级提示词（优先级 system）',
                  helperText: '默认关闭；空白提示词不注入。',
                  border: OutlineInputBorder(),
                ),
              ),
              Wrap(
                alignment: WrapAlignment.end,
                spacing: 8,
                runSpacing: 8,
                children: [
                  TextButton(
                    onPressed: _saving
                        ? null
                        : () {
                            final stored = _prompts
                                .where((p) => p['modelId'] == _active)
                                .firstOrNull;
                            setState(() {
                              draft.text.text =
                                  stored?['prompt']?.toString() ?? '';
                              draft.enabled = stored?['enabled'] == true;
                              _error = null;
                            });
                          },
                    child: const Text('取消提示词修改'),
                  ),
                  OutlinedButton(
                    onPressed: _saving
                        ? null
                        : () => _run(() async {
                            await widget.api.put(_path, {
                              'name': _saved!['name'],
                              'baseUrl': _saved!['baseUrl'],
                              'defaultModel': _active,
                            });
                            if (mounted) {
                              setState(() {
                                _saved!['defaultModel'] = _active;
                                _model.text = _active!;
                                _notice = '默认模型已更新';
                              });
                            }
                          }),
                    child: const Text('设为默认模型'),
                  ),
                  FilledButton(
                    onPressed: _saving ? null : _savePrompt,
                    child: const Text('保存模型提示词'),
                  ),
                ],
              ),
            ],
          ],
          if (_saving) const LinearProgressIndicator(),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
          if (_notice != null)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Semantics(liveRegion: true, child: Text(_notice!)),
            ),
        ],
      ),
    );
  }
}

class _MediaPane extends StatefulWidget {
  const _MediaPane({super.key, required this.api, required this.config});
  final YaojingServerApi api;
  final Map<String, dynamic> config;
  @override
  State<_MediaPane> createState() => _MediaPaneState();
}

class _MediaPaneState extends State<_MediaPane> {
  late String _savedUrl =
      widget.config['baseUrl']?.toString() ??
      (widget.config['provider'] == 'mimo'
          ? 'https://api.xiaomimimo.com/v1'
          : 'https://latent.moe');
  late final _url = TextEditingController(text: _savedUrl);
  final _key = TextEditingController();
  final _form = GlobalKey<FormState>();
  bool _saving = false;
  String? _status;
  @override
  void dispose() {
    _url.dispose();
    _key.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_form.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _status = null;
    });
    try {
      await widget.api.put('/media-configs/${widget.config['provider']}', {
        'baseUrl': _url.text.trim(),
        if (_key.text.trim().isNotEmpty) 'apiKey': _key.text.trim(),
      });
      if (mounted) {
        setState(() {
          _savedUrl = _url.text.trim();
          _key.clear();
          _status = '媒体配置已保存';
        });
      }
    } catch (_) {
      if (mounted) setState(() => _status = '保存失败，草稿已保留。请重试。');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(16),
      child: Form(
        key: _form,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              widget.config['provider'] == 'mimo'
                  ? '语音合成 · MiMo'
                  : '图片生成 · Latent',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 20),
            TextFormField(
              controller: _url,
              enabled: !_saving,
              keyboardType: TextInputType.url,
              decoration: const InputDecoration(
                labelText: 'Base URL',
                border: OutlineInputBorder(),
              ),
              validator: (v) {
                final u = Uri.tryParse(v ?? '');
                return u?.scheme != 'https' || u!.host.isEmpty
                    ? '请输入 HTTPS 地址。'
                    : null;
              },
            ),
            const SizedBox(height: 16),
            TextField(
              controller: _key,
              enabled: !_saving,
              obscureText: true,
              autocorrect: false,
              enableSuggestions: false,
              decoration: const InputDecoration(
                labelText: 'API Key',
                helperText: '留空以保留当前密钥；密钥仅在服务器加密保存。',
                helperMaxLines: 3,
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 12),
            if (_status != null) Text(_status!),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 12,
              runSpacing: 8,
              children: [
                TextButton(
                  onPressed: _saving
                      ? null
                      : () => setState(() {
                          _url.text = _savedUrl;
                          _key.clear();
                          _status = null;
                        }),
                  child: const Text('取消'),
                ),
                FilledButton(
                  onPressed: _saving ? null : _save,
                  child: const Text('保存媒体配置'),
                ),
              ],
            ),
          ],
        ),
      ),
    ),
  );
}
