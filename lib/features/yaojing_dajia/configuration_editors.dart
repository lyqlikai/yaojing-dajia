import 'package:flutter/material.dart';
import 'configuration_page.dart';
import 'server_api.dart';

List<Map<String, dynamic>> _rows(dynamic value) => value is List
    ? value.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
    : [];

/// Save stays on this route on failure; cancellation never submits a draft.
class SelectionConfigurationPage extends StatefulWidget {
  const SelectionConfigurationPage({
    super.key,
    this.onComplete,
    required this.title,
    required this.items,
    required this.onSave,
    this.multiple = false,
    this.initial = const {},
    this.saveLabel = '保存',
  });
  final String title;
  final List<Map<String, dynamic>> items;
  final Set<String> initial;
  final bool multiple;
  final String saveLabel;
  final Future<Object?> Function(Set<String>) onSave;
  final void Function(Object?)? onComplete;
  @override
  State<SelectionConfigurationPage> createState() =>
      _SelectionConfigurationPageState();
}

class _SelectionConfigurationPageState
    extends State<SelectionConfigurationPage> {
  late final _selected = {...widget.initial};
  bool _saving = false;
  String? _error;
  Future<void> _save() async {
    if (_saving || _selected.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final result = await widget.onSave({..._selected});
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        if (widget.onComplete != null) {
          widget.onComplete!(result);
        } else {
          Navigator.pop(context, result);
        }
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    inline: widget.onComplete != null,
    title: Text(widget.title),
    content: Column(
      children: [
        for (final item in widget.items)
          CheckboxListTile(
            value: _selected.contains(item['id'].toString()),
            title: Text(item['name']?.toString() ?? item['id'].toString()),
            onChanged: _saving
                ? null
                : (v) => setState(() {
                    if (!widget.multiple) _selected.clear();
                    if (v == true) {
                      _selected.add(item['id'].toString());
                    } else {
                      _selected.remove(item['id'].toString());
                    }
                  }),
          ),
        if (_error != null)
          Text(
            _error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: _saving
            ? null
            : () {
                if (widget.onComplete != null) {
                  widget.onComplete!(null);
                } else {
                  Navigator.pop(context);
                }
              },
        child: const Text('取消'),
      ),
      FilledButton(
        onPressed: _saving || _selected.isEmpty ? null : _save,
        child: Text(
          _saving
              ? '保存中…'
              : widget.multiple
              ? (_selected.length > 1 ? '创建群聊（${_selected.length}）' : '开始聊天')
              : widget.saveLabel,
        ),
      ),
    ],
  );
}

class ImagePromptEditorPage extends StatefulWidget {
  const ImagePromptEditorPage({super.key, required this.onGenerate});
  final Future<void> Function(String) onGenerate;
  @override
  State<ImagePromptEditorPage> createState() => _ImagePromptEditorPageState();
}

class _ImagePromptEditorPageState extends State<ImagePromptEditorPage> {
  final _prompt = TextEditingController();
  bool _saving = false;
  String? _error;
  @override
  void dispose() {
    _prompt.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || _prompt.text.trim().isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.onGenerate(_prompt.text.trim());
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    title: const Text('生成图片'),
    content: Column(
      children: [
        TextField(
          controller: _prompt,
          enabled: !_saving,
          autofocus: true,
          minLines: 3,
          maxLines: 12,
          decoration: const InputDecoration(labelText: '图片描述'),
          onChanged: (_) => setState(() {}),
        ),
        if (_saving) const LinearProgressIndicator(),
        if (_error != null)
          Text(
            _error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: _saving ? null : () => Navigator.pop(context),
        child: const Text('取消'),
      ),
      FilledButton(
        onPressed: _saving || _prompt.text.trim().isEmpty ? null : _save,
        child: Text(_saving ? '生成中…' : '生成'),
      ),
    ],
  );
}

class CharacterPromptEditorPage extends StatefulWidget {
  const CharacterPromptEditorPage({
    super.key,
    this.onComplete,
    required this.api,
    required this.character,
  });
  final YaojingServerApi api;
  final Map<String, dynamic> character;
  final void Function(bool?)? onComplete;
  @override
  State<CharacterPromptEditorPage> createState() =>
      _CharacterPromptEditorPageState();
}

class _CharacterPromptEditorPageState extends State<CharacterPromptEditorPage> {
  late final _prompt = TextEditingController(
    text: widget.character['systemPrompt']?.toString() ?? '',
  );
  late final _model = TextEditingController(
    text: widget.character['modelOverride']?.toString() ?? '',
  );
  late final _limit = TextEditingController(
    text: (widget.character['contextLimit'] ?? 128000).toString(),
  );
  final _form = GlobalKey<FormState>();
  bool _saving = false;
  String? _error;
  @override
  void dispose() {
    _prompt.dispose();
    _model.dispose();
    _limit.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_form.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final result = await widget.api.put(
        '/characters/${Uri.encodeComponent(widget.character['id'].toString())}',
        {
          'systemPrompt': _prompt.text,
          'modelOverride': _model.text.trim(),
          'contextLimit': int.parse(_limit.text),
        },
      );
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        widget.character.addAll(result);
        if (widget.onComplete != null) {
          widget.onComplete!(true);
        } else {
          Navigator.pop(context, true);
        }
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    inline: widget.onComplete != null,
    title: const Text('人设提示词与高级设置'),
    content: Form(
      key: _form,
      child: Column(
        children: [
          TextFormField(
            controller: _prompt,
            enabled: !_saving,
            minLines: 8,
            maxLines: 20,
            maxLength: 40000,
            decoration: const InputDecoration(labelText: '人设提示词'),
          ),
          TextFormField(
            controller: _model,
            enabled: !_saving,
            maxLength: 512,
            decoration: const InputDecoration(
              labelText: '模型覆盖 ID（选填）',
              helperText: '留空使用关联 API 的默认模型。优先提示词按实际模型 ID 匹配。',
            ),
          ),
          TextFormField(
            controller: _limit,
            enabled: !_saving,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(labelText: '上下文 token 上限'),
            validator: (v) {
              final n = int.tryParse(v ?? '');
              return n == null || n < 1024 || n > 2000000
                  ? '请输入 1024–2000000 之间的整数'
                  : null;
            },
          ),
          if (_error != null)
            Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: _saving
            ? null
            : () {
                if (widget.onComplete != null) {
                  widget.onComplete!(null);
                } else {
                  Navigator.pop(context);
                }
              },
        child: const Text('取消'),
      ),
      FilledButton(
        onPressed: _saving ? null : _save,
        child: Text(_saving ? '保存中…' : '保存'),
      ),
    ],
  );
}

class LlmProfileEditorPage extends StatefulWidget {
  const LlmProfileEditorPage({super.key, required this.api, this.profile});
  final YaojingServerApi api;
  final Map<String, dynamic>? profile;
  @override
  State<LlmProfileEditorPage> createState() => _LlmProfileEditorPageState();
}

class _LlmProfileEditorPageState extends State<LlmProfileEditorPage> {
  final _form = GlobalKey<FormState>();
  late final _name = TextEditingController(
    text: widget.profile?['name']?.toString() ?? '',
  );
  late final _url = TextEditingController(
    text: widget.profile?['baseUrl']?.toString() ?? 'https://',
  );
  late final _model = TextEditingController(
    text: widget.profile?['defaultModel']?.toString() ?? '',
  );
  final _key = TextEditingController();
  bool _saving = false;
  String? _error;
  @override
  void dispose() {
    for (final c in [_name, _url, _model, _key]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_form.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final payload = <String, dynamic>{
        'name': _name.text.trim(),
        'baseUrl': _url.text.trim(),
        'defaultModel': _model.text.trim(),
        if (_key.text.trim().isNotEmpty) 'apiKey': _key.text.trim(),
      };
      final p = widget.profile;
      final saved = p == null
          ? await widget.api.post('/llm-api-profiles', payload)
          : await widget.api.put(
              '/llm-api-profiles/${Uri.encodeComponent(p['id'].toString())}',
              payload,
            );
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.pop(context, saved);
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    title: Text(widget.profile == null ? '新增 LLM API' : '编辑 LLM API'),
    content: Form(
      key: _form,
      child: Column(
        children: [
          TextFormField(
            controller: _name,
            enabled: !_saving,
            decoration: const InputDecoration(labelText: '配置名称'),
            validator: (v) => v == null || v.trim().isEmpty ? '请输入配置名称' : null,
          ),
          TextFormField(
            controller: _url,
            enabled: !_saving,
            keyboardType: TextInputType.url,
            decoration: const InputDecoration(labelText: 'Base URL'),
            validator: (v) => Uri.tryParse(v ?? '')?.scheme != 'https'
                ? '请输入 HTTPS 地址。'
                : null,
          ),
          TextFormField(
            controller: _key,
            enabled: !_saving,
            obscureText: true,
            decoration: InputDecoration(
              labelText: 'API Key（仅发送至服务器）',
              helperText: widget.profile == null ? '请填写服务商密钥' : '留空以保留当前密钥',
            ),
            validator: (v) =>
                widget.profile == null && (v?.trim().isEmpty ?? true)
                ? '请输入 API Key'
                : null,
          ),
          TextFormField(
            controller: _model,
            enabled: !_saving,
            decoration: const InputDecoration(labelText: '默认模型 ID'),
          ),
          const SizedBox(height: 16),
          const Text('保存后选择模型，配置该模型专属的高级提示词。不同 API 配置之间互不共享。'),
          if (_error != null)
            Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: _saving ? null : () => Navigator.pop(context),
        child: const Text('取消'),
      ),
      FilledButton(
        onPressed: _saving ? null : _save,
        child: Text(_saving ? '保存中…' : '保存'),
      ),
    ],
  );
}

class LlmModelsPage extends StatefulWidget {
  const LlmModelsPage({super.key, required this.api, required this.profile});
  final YaojingServerApi api;
  final Map<String, dynamic> profile;
  @override
  State<LlmModelsPage> createState() => _LlmModelsPageState();
}

class _LlmModelsPageState extends State<LlmModelsPage> {
  List<Map<String, dynamic>> _models = [];
  String? _error;
  bool _loading = true;
  final _manual = TextEditingController();
  String get _path =>
      '/llm-api-profiles/${Uri.encodeComponent(widget.profile['id'].toString())}';
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _manual.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await widget.api.get('$_path/models');
      if (mounted) setState(() => _models = _rows(result['items']));
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _open(String id) async {
    if (id.trim().isEmpty) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ModelPriorityPromptPage(
          api: widget.api,
          profile: widget.profile,
          modelId: id.trim(),
        ),
      ),
    );
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('可用模型'),
      actions: [
        IconButton(
          onPressed: _loading ? null : _load,
          icon: const Icon(Icons.refresh),
          tooltip: '刷新模型',
        ),
      ],
    ),
    body: Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 760),
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text('${widget.profile['name']} · 先选择模型，再设置高级提示词'),
            TextField(
              controller: _manual,
              decoration: const InputDecoration(labelText: '模型 ID（也可手动输入）'),
              onSubmitted: _open,
            ),
            TextButton(
              onPressed: () => _open(_manual.text),
              child: const Text('配置此模型'),
            ),
            if (_loading) const Center(child: CircularProgressIndicator()),
            if (_error != null) ...[
              Text(_error!),
              TextButton(onPressed: _load, child: const Text('重试')),
            ],
            for (final model in _models)
              ListTile(
                title: Text(model['id'].toString()),
                subtitle: Text(
                  model['id'] == widget.profile['defaultModel']
                      ? '默认模型 · 高级提示词'
                      : '高级提示词与默认模型设置',
                ),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => _open(model['id'].toString()),
              ),
          ],
        ),
      ),
    ),
  );
}

class ModelPriorityPromptPage extends StatefulWidget {
  const ModelPriorityPromptPage({
    super.key,
    required this.api,
    required this.profile,
    required this.modelId,
  });
  final YaojingServerApi api;
  final Map<String, dynamic> profile;
  final String modelId;
  @override
  State<ModelPriorityPromptPage> createState() =>
      _ModelPriorityPromptPageState();
}

class _ModelPriorityPromptPageState extends State<ModelPriorityPromptPage> {
  final _prompt = TextEditingController();
  bool _enabled = false, _loading = true, _saving = false;
  String? _error;
  String get _path =>
      '/llm-api-profiles/${Uri.encodeComponent(widget.profile['id'].toString())}';
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _prompt.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await widget.api.get('$_path/model-prompts');
      final item = _rows(
        result['items'],
      ).where((e) => e['modelId'] == widget.modelId).firstOrNull;
      if (mounted) {
        setState(() {
          _enabled = item?['enabled'] == true;
          _prompt.text = item?['prompt']?.toString() ?? '';
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e.toString();
        });
      }
    }
  }

  Future<void> _save({bool setDefault = false}) async {
    if (_saving || _loading) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      if (setDefault) {
        await widget.api.put(_path, {
          'name': widget.profile['name'],
          'baseUrl': widget.profile['baseUrl'],
          'defaultModel': widget.modelId,
        });
        if (mounted) {
          widget.profile['defaultModel'] = widget.modelId;
          ScaffoldMessenger.of(
            context,
          ).showSnackBar(const SnackBar(content: Text('默认模型已更新')));
        }
      } else {
        await widget.api.put('$_path/model-prompts', {
          'modelId': widget.modelId,
          'enabled': _enabled,
          'prompt': _prompt.text,
        });
        if (mounted && ModalRoute.of(context)?.isCurrent == true) {
          Navigator.pop(context);
        }
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    title: const Text('模型高级提示词'),
    content: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          '${widget.profile['name']} / ${widget.modelId}',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 12),
        const Text(
          '优先级系统提示词：在该 API 配置与模型的每次文本模型调用中，作为独立 system 内容放在人设提示词之前（含私聊、群聊及摘要）。不会修改人设或历史。此顺序不代表可以覆盖服务商安全规则或其指令层级。',
        ),
        if (_loading) ...[
          if (_error == null)
            const LinearProgressIndicator()
          else
            TextButton(onPressed: _load, child: const Text('重试加载')),
        ],
        SwitchListTile(
          title: const Text('启用优先级系统提示词'),
          value: _enabled,
          onChanged: _loading || _saving
              ? null
              : (v) => setState(() => _enabled = v),
        ),
        TextField(
          controller: _prompt,
          enabled: !_loading && !_saving,
          minLines: 8,
          maxLines: 20,
          maxLength: 40000,
          decoration: const InputDecoration(
            labelText: '高级提示词（优先级 system）',
            hintText: '例如：使用生动的虚构叙事，保持人物语气一致。',
            helperText: '默认关闭；空白提示词不注入。示例不会自动填入或启用。',
          ),
        ),
        if (_error != null)
          Text(
            _error!,
            style: TextStyle(color: Theme.of(context).colorScheme.error),
          ),
      ],
    ),
    actions: [
      TextButton(
        onPressed: _saving ? null : () => Navigator.pop(context),
        child: const Text('取消'),
      ),
      OutlinedButton(
        onPressed: _saving || _loading ? null : () => _save(setDefault: true),
        child: const Text('设为默认模型'),
      ),
      FilledButton(
        onPressed: _saving || _loading ? null : _save,
        child: Text(_saving ? '保存中…' : '保存'),
      ),
    ],
  );
}
