import 'dart:async';

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';

import 'server_api.dart';

List<Map<String, dynamic>> _items(dynamic value) => value is List
    ? value
          .whereType<Map>()
          .map((item) => Map<String, dynamic>.from(item))
          .toList()
    : <Map<String, dynamic>>[];

// A dialog's pop future completes before its reverse animation unmounts fields.
// Keep their controllers alive until the dialog subtree is actually disposed.
class _DialogControllers extends StatefulWidget {
  const _DialogControllers({required this.controllers, required this.child});
  final List<TextEditingController> controllers;
  final Widget child;

  @override
  State<_DialogControllers> createState() => _DialogControllersState();
}

class _DialogControllersState extends State<_DialogControllers> {
  @override
  void dispose() {
    for (final controller in widget.controllers) {
      controller.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class YaojingDajiaApp extends StatefulWidget {
  const YaojingDajiaApp({super.key, this.api});

  /// Optional API owned and closed by this app's state.
  final YaojingServerApi? api;

  @override
  State<YaojingDajiaApp> createState() => _YaojingDajiaAppState();
}

class _YaojingDajiaAppState extends State<YaojingDajiaApp> {
  late final _api = widget.api ?? YaojingServerApi();
  bool _loading = true;
  bool _authenticated = false;
  String? _restoreError;

  @override
  void initState() {
    super.initState();
    _restoreSession();
  }

  Future<void> _restoreSession() async {
    try {
      await _api.load();
      if (!mounted) return;
      if (_api.isAuthenticated) {
        try {
          await _api.get('/me');
          if (!mounted) return;
          _authenticated = true;
        } on YaojingApiException catch (error) {
          if (!mounted) return;
          if (error.statusCode != 401) rethrow;
          _restoreError = '登录会话已过期，请重新登录。';
          await _api.logout();
        }
      }
    } catch (error) {
      if (mounted) _restoreError = error.toString();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _authenticatedNow() => setState(() => _authenticated = true);

  Future<void> _logout() async {
    _restoreError = null;
    try {
      await _api.logout();
    } catch (error) {
      if (mounted) {
        _restoreError = '已在本机退出，但远程会话可能仍然有效：$error';
      }
    } finally {
      if (mounted) setState(() => _authenticated = false);
    }
  }

  @override
  void dispose() {
    _api.close();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: '妖精打架',
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF8156D8)),
      useMaterial3: true,
    ),
    home: _loading
        ? const Scaffold(body: Center(child: CircularProgressIndicator()))
        : _authenticated
        ? _MainShell(api: _api, onLogout: _logout)
        : _ConnectPage(
            api: _api,
            onAuthenticated: _authenticatedNow,
            initialError: _restoreError,
          ),
  );
}

class _ConnectPage extends StatefulWidget {
  const _ConnectPage({
    required this.api,
    required this.onAuthenticated,
    this.initialError,
  });
  final YaojingServerApi api;
  final VoidCallback onAuthenticated;
  final String? initialError;

  @override
  State<_ConnectPage> createState() => _ConnectPageState();
}

class _ConnectPageState extends State<_ConnectPage> {
  late final _server = TextEditingController(text: widget.api.baseUrl ?? '');
  final _username = TextEditingController();
  final _password = TextEditingController();
  final _setupToken = TextEditingController();
  bool? _initialized;
  bool _working = false;
  int _serverRevision = 0;
  late String? _error = widget.initialError;

  @override
  void dispose() {
    _server.dispose();
    _username.dispose();
    _password.dispose();
    _setupToken.dispose();
    super.dispose();
  }

  Future<void> _probe() async {
    final revision = _serverRevision;
    final server = _server.text;
    setState(() {
      _working = true;
      _error = null;
    });
    try {
      await widget.api.setServerUrl(server);
      if (!mounted || revision != _serverRevision) return;
      final result = await widget.api.get('/setup/status');
      if (!mounted || revision != _serverRevision) return;
      setState(() => _initialized = result['initialized'] == true);
    } catch (error) {
      if (!mounted || revision != _serverRevision) return;
      setState(() {
        _initialized = null;
        _error = error.toString();
      });
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _authenticate() async {
    setState(() {
      _working = true;
      _error = null;
    });
    try {
      if (_initialized == null) await _probe();
      if (!mounted || _initialized == null) return;
      if (_initialized == true) {
        await widget.api.login(
          username: _username.text.trim(),
          password: _password.text,
        );
      } else {
        await widget.api.setup(
          setupToken: _setupToken.text,
          username: _username.text.trim(),
          password: _password.text,
        );
      }
      if (!mounted) return;
      _password.clear();
      _setupToken.clear();
      widget.onAuthenticated();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 460),
          child: ListView(
            padding: const EdgeInsets.all(24),
            shrinkWrap: true,
            children: [
              const SizedBox(height: 32),
              Icon(
                Icons.auto_awesome,
                size: 52,
                color: Theme.of(context).colorScheme.primary,
              ),
              const SizedBox(height: 12),
              Text(
                '妖精打架',
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                  fontWeight: FontWeight.bold,
                ),
              ),
              const SizedBox(height: 8),
              const Text('连接你的专属服务器，开始与数字人聊天。', textAlign: TextAlign.center),
              const SizedBox(height: 28),
              TextField(
                controller: _server,
                onChanged: (_) => setState(() {
                  _serverRevision++;
                  _initialized = null;
                  _error = null;
                }),
                keyboardType: TextInputType.url,
                decoration: const InputDecoration(
                  labelText: '服务器 HTTPS 地址',
                  hintText: 'https://chat.example.com',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _working ? null : _probe,
                icon: const Icon(Icons.link),
                label: const Text('检查服务器'),
              ),
              if (_initialized != null) ...[
                const SizedBox(height: 12),
                TextField(
                  controller: _username,
                  textInputAction: TextInputAction.next,
                  decoration: const InputDecoration(
                    labelText: '用户名',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _password,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: '密码',
                    border: OutlineInputBorder(),
                  ),
                ),
                if (_initialized == false) ...[
                  const SizedBox(height: 10),
                  TextField(
                    controller: _setupToken,
                    obscureText: true,
                    decoration: const InputDecoration(
                      labelText: '首次初始化令牌',
                      border: OutlineInputBorder(),
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _working ? null : _authenticate,
                  child: Text(_initialized == true ? '登录' : '初始化并登录'),
                ),
              ],
              if (_working)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Center(child: CircularProgressIndicator()),
                ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Text(
                    _error!,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}

class _MainShell extends StatefulWidget {
  const _MainShell({required this.api, required this.onLogout});
  final YaojingServerApi api;
  final Future<void> Function() onLogout;

  @override
  State<_MainShell> createState() => _MainShellState();
}

class _MainShellState extends State<_MainShell> {
  int _index = 0;

  @override
  Widget build(BuildContext context) {
    final pages = <Widget>[
      _ConversationsPage(api: widget.api),
      _CharactersPage(api: widget.api),
      _StatsPage(api: widget.api),
      _SettingsPage(api: widget.api, onLogout: widget.onLogout),
    ];
    return Scaffold(
      body: SafeArea(
        child: IndexedStack(index: _index, children: pages),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (value) => setState(() => _index = value),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.chat_bubble_outline),
            selectedIcon: Icon(Icons.chat_bubble),
            label: '聊天',
          ),
          NavigationDestination(
            icon: Icon(Icons.face_outlined),
            selectedIcon: Icon(Icons.face),
            label: '数字人',
          ),
          NavigationDestination(
            icon: Icon(Icons.bar_chart_outlined),
            selectedIcon: Icon(Icons.bar_chart),
            label: '统计',
          ),
          NavigationDestination(
            icon: Icon(Icons.settings_outlined),
            selectedIcon: Icon(Icons.settings),
            label: '设置',
          ),
        ],
      ),
    );
  }
}

class _ConversationsPage extends StatefulWidget {
  const _ConversationsPage({required this.api});
  final YaojingServerApi api;
  @override
  State<_ConversationsPage> createState() => _ConversationsPageState();
}

class _ConversationsPageState extends State<_ConversationsPage> {
  List<Map<String, dynamic>> _conversations = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await widget.api.get('/conversations');
      if (mounted) {
        setState(() {
          _conversations = _items(result['items']);
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _newConversation() async {
    try {
      final result = await widget.api.get('/characters');
      if (!mounted) return;
      final characters = _items(result['items']);
      if (characters.isEmpty) {
        _showMessage('先创建数字人并选择 LLM API 配置。');
        return;
      }
      final selected = <String>{};
      final ids = await showModalBottomSheet<List<String>>(
        context: context,
        isScrollControlled: true,
        builder: (sheetContext) => StatefulBuilder(
          builder: (context, setSheetState) => SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text('选择聊天对象', style: Theme.of(context).textTheme.titleLarge),
                  const SizedBox(height: 12),
                  ...characters.map(
                    (character) => CheckboxListTile(
                      value: selected.contains(character['id']),
                      title: Text(character['name']?.toString() ?? '未命名数字人'),
                      onChanged: (checked) => setSheetState(() {
                        if (checked == true) {
                          selected.add(character['id'].toString());
                        } else {
                          selected.remove(character['id']);
                        }
                      }),
                    ),
                  ),
                  FilledButton(
                    onPressed: selected.isEmpty
                        ? null
                        : () => Navigator.pop(sheetContext, selected.toList()),
                    child: const Text('开始聊天'),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
      if (ids == null || ids.isEmpty) return;
      final created = await widget.api.post('/conversations', {
        'type': ids.length == 1 ? 'private' : 'group',
        'characterIds': ids,
      });
      await _load();
      if (!mounted) return;
      await Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => _ChatPage(api: widget.api, conversation: created),
        ),
      );
      await _load();
    } catch (error) {
      _showMessage(error.toString());
    }
  }

  void _showMessage(String text) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('聊天'),
      actions: [
        IconButton(
          onPressed: _load,
          icon: const Icon(Icons.refresh),
          tooltip: '刷新',
        ),
      ],
    ),
    floatingActionButton: FloatingActionButton(
      heroTag: 'new-conversation',
      onPressed: _newConversation,
      child: const Icon(Icons.add),
    ),
    body: _loading
        ? const Center(child: CircularProgressIndicator())
        : _error != null
        ? Center(child: Text(_error!))
        : _conversations.isEmpty
        ? const Center(child: Text('还没有对话，点右下角开始聊天。'))
        : RefreshIndicator(
            onRefresh: _load,
            child: ListView.builder(
              itemCount: _conversations.length,
              itemBuilder: (context, index) {
                final item = _conversations[index];
                final members = _items(item['members'])
                    .map((member) => member['name']?.toString() ?? '')
                    .where((name) => name.isNotEmpty)
                    .join('、');
                return ListTile(
                  leading: CircleAvatar(
                    child: Icon(
                      item['type'] == 'group' ? Icons.groups : Icons.face,
                    ),
                  ),
                  title: Text(item['title']?.toString() ?? members),
                  subtitle: Text(
                    (item['lastMessage']?.toString().isNotEmpty ?? false)
                        ? item['lastMessage'].toString()
                        : members,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  onTap: () async {
                    await Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) =>
                            _ChatPage(api: widget.api, conversation: item),
                      ),
                    );
                    await _load();
                  },
                );
              },
            ),
          ),
  );
}

class _CharactersPage extends StatefulWidget {
  const _CharactersPage({required this.api});
  final YaojingServerApi api;
  @override
  State<_CharactersPage> createState() => _CharactersPageState();
}

class _CharactersPageState extends State<_CharactersPage> {
  List<Map<String, dynamic>> _characters = [];
  List<Map<String, dynamic>> _profiles = [];
  bool _openingCharacter = false;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final values = await Future.wait([
        widget.api.get('/characters'),
        widget.api.get('/llm-api-profiles'),
      ]);
      if (mounted) {
        setState(() {
          _characters = _items(values[0]['items']);
          _profiles = _items(values[1]['items']);
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _createCharacter() async {
    if (_openingCharacter) return;
    _openingCharacter = true;
    try {
      final result = await widget.api.get('/llm-api-profiles');
      if (!mounted) return;
      _profiles = _items(result['items']);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return;
    } finally {
      _openingCharacter = false;
    }
    if (_profiles.isEmpty) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('请先到设置页配置 LLM API。')));
      return;
    }
    final name = TextEditingController();
    final prompt = TextEditingController();
    final relation = TextEditingController();
    final preferences = TextEditingController();
    final location = TextEditingController();
    final appearance = TextEditingController();
    String? profileId = _profiles.first['id']?.toString();
    final payload = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (dialogContext) => _DialogControllers(
        controllers: [
          name,
          prompt,
          relation,
          preferences,
          location,
          appearance,
        ],
        child: StatefulBuilder(
          builder: (context, setDialogState) => AlertDialog(
            title: const Text('新建数字人'),
            content: SizedBox(
              width: 480,
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    TextField(
                      controller: name,
                      decoration: const InputDecoration(labelText: '名称'),
                    ),
                    TextField(
                      controller: prompt,
                      minLines: 2,
                      maxLines: 5,
                      decoration: const InputDecoration(labelText: '人设提示词'),
                    ),
                    TextField(
                      controller: relation,
                      decoration: const InputDecoration(labelText: '与你的关系'),
                    ),
                    TextField(
                      controller: preferences,
                      decoration: const InputDecoration(labelText: '说话偏好'),
                    ),
                    TextField(
                      controller: location,
                      decoration: const InputDecoration(labelText: '所在地'),
                    ),
                    TextField(
                      controller: appearance,
                      decoration: const InputDecoration(labelText: '外貌设定'),
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      initialValue: profileId,
                      decoration: const InputDecoration(
                        labelText: 'LLM API 配置',
                      ),
                      items: _profiles
                          .map(
                            (profile) => DropdownMenuItem(
                              value: profile['id']?.toString(),
                              child: Text(profile['name']?.toString() ?? '未命名'),
                            ),
                          )
                          .toList(),
                      onChanged: (value) =>
                          setDialogState(() => profileId = value),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: const Text('取消'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(dialogContext, {
                  'name': name.text.trim(),
                  'systemPrompt': prompt.text,
                  'userRelationship': relation.text,
                  'speakingPreferences': preferences.text,
                  'location': location.text,
                  'appearance': appearance.text,
                  'llmProfileId': profileId,
                  'contextLimit': 128000,
                }),
                child: const Text('保存'),
              ),
            ],
          ),
        ),
      ),
    );
    if (payload == null) return;
    try {
      await widget.api.post('/characters', payload);
      await _load();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('数字人'),
      actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
    ),
    floatingActionButton: FloatingActionButton(
      heroTag: 'new-character',
      onPressed: _createCharacter,
      child: const Icon(Icons.person_add_alt_1),
    ),
    body: _loading
        ? const Center(child: CircularProgressIndicator())
        : _error != null
        ? Center(child: Text(_error!))
        : _characters.isEmpty
        ? const Center(child: Text('创建你的第一个数字人。'))
        : RefreshIndicator(
            onRefresh: _load,
            child: ListView.builder(
              itemCount: _characters.length,
              itemBuilder: (context, index) {
                final character = _characters[index];
                return Card(
                  margin: const EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 6,
                  ),
                  child: ListTile(
                    leading: const CircleAvatar(child: Icon(Icons.face)),
                    title: Text(character['name']?.toString() ?? ''),
                    subtitle: Text(
                      '${character['llmProfileName'] ?? '未配置 API'} · ${character['location'] ?? ''}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => showDialog<void>(
                      context: context,
                      builder: (context) => AlertDialog(
                        title: Text(character['name']?.toString() ?? ''),
                        content: Text(
                          character['systemPrompt']?.toString().isNotEmpty ==
                                  true
                              ? character['systemPrompt'].toString()
                              : '尚未填写人设提示词。',
                        ),
                        actions: [
                          TextButton(
                            onPressed: () => Navigator.pop(context),
                            child: const Text('关闭'),
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
  );
}

class _SettingsPage extends StatefulWidget {
  const _SettingsPage({required this.api, required this.onLogout});
  final YaojingServerApi api;
  final Future<void> Function() onLogout;
  @override
  State<_SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<_SettingsPage> {
  List<Map<String, dynamic>> _profiles = [];
  bool _loading = true;
  String? _error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await widget.api.get('/llm-api-profiles');
      if (mounted) {
        setState(() {
          _profiles = _items(result['items']);
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _addProfile() async {
    final name = TextEditingController();
    final baseUrl = TextEditingController(text: 'https://');
    final key = TextEditingController();
    final model = TextEditingController();
    final payload = await showDialog<Map<String, String>>(
      context: context,
      builder: (dialogContext) => _DialogControllers(
        controllers: [name, baseUrl, key, model],
        child: AlertDialog(
          title: const Text('新增 LLM API'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: name,
                  decoration: const InputDecoration(labelText: '配置名称'),
                ),
                TextField(
                  controller: baseUrl,
                  keyboardType: TextInputType.url,
                  decoration: const InputDecoration(labelText: 'Base URL'),
                ),
                TextField(
                  controller: key,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'API Key（仅发送至服务器）',
                  ),
                ),
                TextField(
                  controller: model,
                  decoration: const InputDecoration(labelText: '默认模型 ID'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(dialogContext, {
                'name': name.text.trim(),
                'baseUrl': baseUrl.text.trim(),
                'apiKey': key.text.trim(),
                'defaultModel': model.text.trim(),
              }),
              child: const Text('保存'),
            ),
          ],
        ),
      ),
    );
    if (payload == null) return;
    try {
      await widget.api.post('/llm-api-profiles', payload);
      await _load();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('设置')),
    body: _loading
        ? const Center(child: CircularProgressIndicator())
        : ListView(
            padding: const EdgeInsets.all(12),
            children: [
              ListTile(
                title: const Text('服务器'),
                subtitle: Text(widget.api.baseUrl ?? '未设置'),
              ),
              const Divider(),
              ListTile(
                title: const Text('LLM API 配置'),
                subtitle: const Text('密钥只保存在服务器端'),
                trailing: IconButton(
                  onPressed: _addProfile,
                  icon: const Icon(Icons.add),
                ),
              ),
              if (_error != null)
                Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ..._profiles.map(
                (profile) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.cloud_outlined),
                    title: Text(profile['name']?.toString() ?? ''),
                    subtitle: Text(
                      '${profile['baseUrl'] ?? ''}\n${profile['defaultModel'] ?? ''} · ${profile['hasApiKey'] == true ? '密钥已保存' : '缺少密钥'}',
                    ),
                    isThreeLine: true,
                    trailing: IconButton(
                      tooltip: '获取模型列表',
                      icon: const Icon(Icons.refresh),
                      onPressed: () async {
                        try {
                          final result = await widget.api.get(
                            '/llm-api-profiles/${profile['id']}/models',
                          );
                          if (context.mounted) {
                            showDialog<void>(
                              context: context,
                              builder: (context) => AlertDialog(
                                title: const Text('可用模型'),
                                content: SizedBox(
                                  width: 360,
                                  height: 400,
                                  child: ListView(
                                    children: _items(result['items'])
                                        .map(
                                          (model) => ListTile(
                                            title: Text(
                                              model['id']?.toString() ?? '',
                                            ),
                                          ),
                                        )
                                        .toList(),
                                  ),
                                ),
                                actions: [
                                  TextButton(
                                    onPressed: () => Navigator.pop(context),
                                    child: const Text('关闭'),
                                  ),
                                ],
                              ),
                            );
                          }
                        } catch (error) {
                          if (context.mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text(error.toString())),
                            );
                          }
                        }
                      },
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 20),
              OutlinedButton.icon(
                onPressed: () async {
                  await widget.onLogout();
                },
                icon: const Icon(Icons.logout),
                label: const Text('退出登录'),
              ),
            ],
          ),
  );
}

class _StatsPage extends StatefulWidget {
  const _StatsPage({required this.api});
  final YaojingServerApi api;
  @override
  State<_StatsPage> createState() => _StatsPageState();
}

class _StatsPageState extends State<_StatsPage> {
  Map<String, dynamic> _stats = {};
  bool _loading = true;
  String? _error;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await widget.api.get('/stats');
      if (mounted) {
        setState(() {
          _stats = result;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final days = _items(_stats['daily']);
    final rounds = days
        .map((day) => (day['dialogueRounds'] as num?)?.toDouble() ?? 0)
        .toList();
    final tokens = days
        .map((day) => (day['totalTokens'] as num?)?.toDouble() ?? 0)
        .toList();
    return Scaffold(
      appBar: AppBar(
        title: const Text('统计'),
        actions: [
          IconButton(onPressed: _load, icon: const Icon(Icons.refresh)),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
          ? Center(child: Text(_error!))
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Wrap(
                    spacing: 10,
                    runSpacing: 10,
                    children: [
                      _StatCard(
                        title: '对话轮次',
                        value: '${_stats['dialogueRounds'] ?? 0}',
                        icon: Icons.chat,
                      ),
                      _StatCard(
                        title: '生图次数',
                        value: '${_stats['imageRequests'] ?? 0}',
                        icon: Icons.image,
                      ),
                      _StatCard(
                        title: 'Token 消耗',
                        value: '${_stats['totalTokens'] ?? 0}',
                        icon: Icons.data_usage,
                      ),
                      _StatCard(
                        title: 'API 请求',
                        value: '${_stats['apiRequests'] ?? 0}',
                        icon: Icons.swap_horiz,
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  Text(
                    '每日对话轮次',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    height: 190,
                    child: _DailyChart(
                      values: rounds,
                      color: Theme.of(context).colorScheme.primary,
                      bars: true,
                    ),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    '每日 Token 消耗',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    height: 190,
                    child: _DailyChart(
                      values: tokens,
                      color: Theme.of(context).colorScheme.tertiary,
                      bars: false,
                    ),
                  ),
                ],
              ),
            ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.title,
    required this.value,
    required this.icon,
  });
  final String title;
  final String value;
  final IconData icon;
  @override
  Widget build(BuildContext context) => SizedBox(
    width: 160,
    child: Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, color: Theme.of(context).colorScheme.primary),
            const SizedBox(height: 8),
            Text(value, style: Theme.of(context).textTheme.headlineSmall),
            Text(title),
          ],
        ),
      ),
    ),
  );
}

class _DailyChart extends StatelessWidget {
  const _DailyChart({
    required this.values,
    required this.color,
    required this.bars,
  });
  final List<double> values;
  final Color color;
  final bool bars;
  @override
  Widget build(BuildContext context) {
    if (values.isEmpty) return const Center(child: Text('暂无数据'));
    if (bars) {
      return BarChart(
        BarChartData(
          gridData: const FlGridData(show: true, drawVerticalLine: false),
          borderData: FlBorderData(show: false),
          titlesData: const FlTitlesData(show: false),
          barGroups: [
            for (var i = 0; i < values.length; i++)
              BarChartGroupData(
                x: i,
                barRods: [
                  BarChartRodData(
                    toY: values[i],
                    color: color,
                    width: 12,
                    borderRadius: BorderRadius.circular(3),
                  ),
                ],
              ),
          ],
        ),
      );
    }
    return LineChart(
      LineChartData(
        gridData: const FlGridData(show: true, drawVerticalLine: false),
        borderData: FlBorderData(show: false),
        titlesData: const FlTitlesData(show: false),
        lineBarsData: [
          LineChartBarData(
            spots: [
              for (var i = 0; i < values.length; i++)
                FlSpot(i.toDouble(), values[i]),
            ],
            isCurved: true,
            color: color,
            barWidth: 3,
            dotData: const FlDotData(show: false),
            belowBarData: BarAreaData(
              show: true,
              color: color.withValues(alpha: 0.12),
            ),
          ),
        ],
      ),
    );
  }
}

class _ChatPage extends StatefulWidget {
  const _ChatPage({required this.api, required this.conversation});
  final YaojingServerApi api;
  final Map<String, dynamic> conversation;
  @override
  State<_ChatPage> createState() => _ChatPageState();
}

class _ChatPageState extends State<_ChatPage> {
  final _composer = TextEditingController();
  final _scroll = ScrollController();
  StreamIterator<Map<String, dynamic>>? _messageEvents;
  List<Map<String, dynamic>> _messages = [];
  List<Map<String, dynamic>> _members = [];
  String? _speakerId;
  bool _sending = false;
  String _streaming = '';
  String? _error;

  @override
  void initState() {
    super.initState();
    _members = _items(widget.conversation['members']);
    _speakerId = _members.isNotEmpty ? _members.first['id']?.toString() : null;
    _load();
  }

  @override
  void dispose() {
    unawaited(_messageEvents?.cancel());
    _composer.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<bool> _load() async {
    try {
      final result = await widget.api.get(
        '/conversations/${widget.conversation['id']}/messages',
      );
      if (!mounted) return false;
      setState(() {
        _messages = _items(result['items']);
        _error = null;
      });
      return true;
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
      return false;
    }
  }

  Future<void> _send() async {
    final text = _composer.text.trim();
    if (text.isEmpty || _sending) return;
    final previousMessages = _messages;
    _composer.clear();
    setState(() {
      _sending = true;
      _streaming = '';
      _error = null;
      _messages = [
        ..._messages,
        {
          'role': 'user',
          'content': text,
          'createdAt': DateTime.now().toIso8601String(),
        },
      ];
    });
    final events = StreamIterator(
      widget.api.sendMessage(
        conversationId: widget.conversation['id'].toString(),
        content: text,
        speakerId: _speakerId,
      ),
    );
    _messageEvents = events;
    bool? reloaded;
    try {
      while (await events.moveNext()) {
        if (!mounted) return;
        final event = events.current;
        if (event['type'] == 'delta') {
          setState(() => _streaming += event['text']?.toString() ?? '');
        }
        if (event['type'] == 'error') {
          throw StateError(event['message']?.toString() ?? '生成失败。');
        }
      }
      if (!mounted) return;
      reloaded = await _load();
      if (!reloaded) throw StateError(_error ?? '无法确认消息是否已保存。');
    } catch (error) {
      if (!mounted) return;
      reloaded ??= await _load();
      if (!mounted) return;
      if (!reloaded) _messages = previousMessages;
      final accepted = _messages
          .skip(previousMessages.length)
          .any(
            (message) =>
                message['role'] == 'user' && message['content'] == text,
          );
      if (!accepted && _composer.text.isEmpty) _composer.text = text;
      setState(() {
        _error = error.toString();
        if (_streaming.isNotEmpty &&
            !_messages
                .skip(previousMessages.length)
                .any(
                  (message) =>
                      message['role'] == 'assistant' &&
                      message['content'] == _streaming,
                )) {
          _messages = [
            ..._messages,
            {'role': 'assistant', 'content': _streaming, 'incomplete': true},
          ];
        }
      });
    } finally {
      unawaited(events.cancel());
      _messageEvents = null;
      if (mounted) {
        setState(() {
          _sending = false;
          _streaming = '';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(widget.conversation['title']?.toString() ?? '聊天'),
    ),
    body: Column(
      children: [
        if (widget.conversation['type'] == 'group' && _members.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: DropdownButtonFormField<String>(
              initialValue: _speakerId,
              decoration: const InputDecoration(
                labelText: '本轮发言角色',
                border: OutlineInputBorder(),
              ),
              items: _members
                  .map(
                    (member) => DropdownMenuItem(
                      value: member['id']?.toString(),
                      child: Text(member['name']?.toString() ?? ''),
                    ),
                  )
                  .toList(),
              onChanged: (value) => setState(() => _speakerId = value),
            ),
          ),
        if (_error != null)
          MaterialBanner(
            content: Text(_error!),
            actions: [
              TextButton(
                onPressed: () => setState(() => _error = null),
                child: const Text('关闭'),
              ),
            ],
          ),
        Expanded(
          child: ListView.builder(
            controller: _scroll,
            padding: const EdgeInsets.all(12),
            itemCount: _messages.length + (_streaming.isNotEmpty ? 1 : 0),
            itemBuilder: (context, index) {
              final streaming = index == _messages.length;
              final message = streaming
                  ? {
                      'role': 'assistant',
                      'content': _streaming,
                      'characterName': _members.firstWhere(
                        (m) => m['id'] == _speakerId,
                        orElse: () => {},
                      )['name'],
                    }
                  : _messages[index];
              final assistant = message['role'] == 'assistant';
              return Align(
                alignment: assistant
                    ? Alignment.centerLeft
                    : Alignment.centerRight,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 520),
                  child: Card(
                    color: assistant
                        ? Theme.of(context).colorScheme.surfaceContainerHighest
                        : Theme.of(context).colorScheme.primaryContainer,
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (assistant && message['characterName'] != null)
                            Text(
                              message['characterName'].toString(),
                              style: Theme.of(context).textTheme.labelSmall,
                            ),
                          if (message['incomplete'] == true)
                            const Text('生成中断 · 未确认保存'),
                          SelectableText(message['content']?.toString() ?? ''),
                        ],
                      ),
                    ),
                  ),
                ),
              );
            },
          ),
        ),
        if (_sending) const LinearProgressIndicator(minHeight: 2),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _composer,
                    minLines: 1,
                    maxLines: 5,
                    onSubmitted: (_) => _send(),
                    decoration: const InputDecoration(
                      hintText: '发送消息…',
                      border: OutlineInputBorder(),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                IconButton.filled(
                  onPressed: _sending ? _nullSend : _send,
                  icon: const Icon(Icons.send),
                ),
              ],
            ),
          ),
        ),
      ],
    ),
  );
  VoidCallback? get _nullSend => null;
}
