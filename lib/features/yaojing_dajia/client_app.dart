import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:uuid/uuid.dart';

import 'character_media.dart';
import 'configuration_page.dart';
import 'configuration_editors.dart';
import 'release_checker.dart';
import 'server_api.dart';

List<Map<String, dynamic>> _items(dynamic value) => value is List
    ? value
          .whereType<Map>()
          .map((item) => Map<String, dynamic>.from(item))
          .toList()
    : <Map<String, dynamic>>[];

class _PageIntro extends StatelessWidget {
  const _PageIntro({
    required this.icon,
    required this.title,
    required this.subtitle,
    this.trailing,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final enlarged = MediaQuery.textScalerOf(context).scale(1) > 1.3;
    final compact = MediaQuery.sizeOf(context).width < 380 || enlarged;
    final heading = Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Icon(icon, size: 24, color: colors.primary),
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            title,
            style: text.titleLarge?.copyWith(fontWeight: FontWeight.w700),
          ),
        ),
        if (!compact && trailing != null) ...[
          const SizedBox(width: 8),
          trailing!,
        ],
      ],
    );
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 8, 4, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          heading,
          Padding(
            padding: const EdgeInsets.only(left: 36, top: 4),
            child: Text(
              subtitle,
              style: text.bodyMedium?.copyWith(color: colors.onSurfaceVariant),
            ),
          ),
          if (compact && trailing != null)
            Align(alignment: AlignmentDirectional.centerEnd, child: trailing!),
        ],
      ),
    );
  }
}

class _EmptyStateCard extends StatelessWidget {
  const _EmptyStateCard({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) => Card(
    elevation: 0,
    color: Theme.of(context).colorScheme.surfaceContainerLow,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 34),
      child: Column(
        children: [
          Icon(icon, size: 38, color: Theme.of(context).colorScheme.primary),
          const SizedBox(height: 12),
          Text(title, style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 4),
          Text(subtitle, textAlign: TextAlign.center),
        ],
      ),
    ),
  );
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
      colorScheme:
          ColorScheme.fromSeed(
            seedColor: const Color(0xFF70465D),
            brightness: Brightness.light,
          ).copyWith(
            surface: const Color(0xFFFAF8F9),
            surfaceContainerLow: const Color(0xFFF5F1F3),
            surfaceContainer: const Color(0xFFEFE9EC),
            onSurface: const Color(0xFF261F23),
            onSurfaceVariant: const Color(0xFF60565D),
            primary: const Color(0xFF70465D),
            onPrimary: Colors.white,
            primaryContainer: const Color(0xFFEFDFE7),
            onPrimaryContainer: const Color(0xFF392531),
            outline: const Color(0xFF80747B),
          ),
      useMaterial3: true,
      scaffoldBackgroundColor: const Color(0xFFFAF8F9),
      cardTheme: CardThemeData(
        color: const Color(0xFFF5F1F3),
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
      appBarTheme: const AppBarTheme(
        centerTitle: false,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        backgroundColor: Color(0xFFFAF8F9),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(minimumSize: const Size(48, 48)),
      ),
      navigationBarTheme: NavigationBarThemeData(
        height: 80,
        elevation: 0,
        backgroundColor: const Color(0xFFFAF8F9),
        indicatorColor: const Color(0xFFEFDFE7),
        indicatorShape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(16)),
        ),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: selected ? 13 : 12,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
          );
        }),
      ),
      inputDecorationTheme: const InputDecorationTheme(
        filled: true,
        fillColor: Color(0xFFF5F1F3),
        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
      ),
    ),
    darkTheme: ThemeData(
      colorScheme:
          ColorScheme.fromSeed(
            seedColor: const Color(0xFFE4B9CD),
            brightness: Brightness.dark,
          ).copyWith(
            surface: const Color(0xFF141416),
            surfaceContainerLow: const Color(0xFF1D1B1E),
            surfaceContainer: const Color(0xFF242126),
            onSurface: const Color(0xFFF2EDF1),
            onSurfaceVariant: const Color(0xFFCDC2C9),
            primary: const Color(0xFFE4B9CD),
            onPrimary: const Color(0xFF402638),
            primaryContainer: const Color(0xFF513848),
            onPrimaryContainer: const Color(0xFFF8EAF1),
            outline: const Color(0xFFA999A4),
          ),
      useMaterial3: true,
      scaffoldBackgroundColor: const Color(0xFF141416),
      cardTheme: CardThemeData(
        color: const Color(0xFF1D1B1E),
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
      appBarTheme: const AppBarTheme(
        centerTitle: false,
        scrolledUnderElevation: 0,
        surfaceTintColor: Colors.transparent,
        backgroundColor: Color(0xFF141416),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(minimumSize: const Size(48, 48)),
      ),
      navigationBarTheme: NavigationBarThemeData(
        height: 80,
        elevation: 0,
        backgroundColor: const Color(0xFF141416),
        indicatorColor: const Color(0xFF513848),
        indicatorShape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.all(Radius.circular(16)),
        ),
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: selected ? 13 : 12,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
          );
        }),
      ),
      inputDecorationTheme: const InputDecorationTheme(
        filled: true,
        fillColor: Color(0xFF242126),
        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
      ),
    ),
    themeMode: ThemeMode.system,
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
    final wide = MediaQuery.sizeOf(context).width >= 900;
    final destinations = const [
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
    ];
    final railDestinations = const [
      NavigationRailDestination(
        icon: Icon(Icons.chat_bubble_outline),
        selectedIcon: Icon(Icons.chat_bubble),
        label: Text('聊天'),
      ),
      NavigationRailDestination(
        icon: Icon(Icons.face_outlined),
        selectedIcon: Icon(Icons.face),
        label: Text('数字人'),
      ),
      NavigationRailDestination(
        icon: Icon(Icons.bar_chart_outlined),
        selectedIcon: Icon(Icons.bar_chart),
        label: Text('统计'),
      ),
      NavigationRailDestination(
        icon: Icon(Icons.settings_outlined),
        selectedIcon: Icon(Icons.settings),
        label: Text('设置'),
      ),
    ];
    return Scaffold(
      body: SafeArea(
        child: Row(
          children: [
            if (wide)
              NavigationRail(
                selectedIndex: _index,
                onDestinationSelected: (value) =>
                    setState(() => _index = value),
                labelType: NavigationRailLabelType.all,
                destinations: railDestinations,
              ),
            Expanded(
              child: IndexedStack(index: _index, children: pages),
            ),
          ],
        ),
      ),
      bottomNavigationBar: wide
          ? null
          : NavigationBar(
              selectedIndex: _index,
              onDestinationSelected: (value) => setState(() => _index = value),
              destinations: destinations,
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
      final created = await Navigator.of(context).push<Map<String, dynamic>>(
        MaterialPageRoute(
          builder: (_) => SelectionConfigurationPage(
            title: '选择聊天对象',
            items: characters,
            multiple: true,
            saveLabel: '开始聊天 / 创建群聊',
            onSave: (ids) => widget.api.post('/conversations', {
              'type': ids.length == 1 ? 'private' : 'group',
              'characterIds': ids.toList(),
            }),
          ),
        ),
      );
      if (!mounted || created == null) return;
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
        : RefreshIndicator(
            onRefresh: _load,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
              children: [
                const _PageIntro(
                  icon: Icons.forum_outlined,
                  title: '最近对话',
                  subtitle: '继续一段熟悉的故事，或开启一场新的聊天。',
                ),
                const SizedBox(height: 14),
                if (_conversations.isEmpty)
                  const _EmptyStateCard(
                    icon: Icons.chat_bubble_outline,
                    title: '还没有对话',
                    subtitle: '点击右下角的加号，选择数字人开始聊天。',
                  )
                else
                  ..._conversations.map((item) {
                    final members = _items(item['members'])
                        .map((member) => member['name']?.toString() ?? '')
                        .where((name) => name.isNotEmpty)
                        .join('、');
                    final lastMessage = item['lastMessage']?.toString() ?? '';
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Card(
                        clipBehavior: Clip.antiAlias,
                        child: ListTile(
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 16,
                            vertical: 8,
                          ),
                          leading: CircleAvatar(
                            radius: 25,
                            backgroundColor: Theme.of(
                              context,
                            ).colorScheme.primaryContainer,
                            child: Icon(
                              item['type'] == 'group'
                                  ? Icons.groups
                                  : Icons.face_outlined,
                              color: Theme.of(context).colorScheme.primary,
                            ),
                          ),
                          title: Text(
                            item['title']?.toString() ?? members,
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                          subtitle: Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              lastMessage.isNotEmpty ? lastMessage : members,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          trailing: const Icon(Icons.chevron_right),
                          onTap: () async {
                            await Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => _ChatPage(
                                  api: widget.api,
                                  conversation: item,
                                ),
                              ),
                            );
                            await _load();
                          },
                        ),
                      ),
                    );
                  }),
              ],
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
      final payload = await Navigator.of(context).push<Map<String, dynamic>>(
        MaterialPageRoute<Map<String, dynamic>>(
          builder: (_) =>
              _CharacterEditorPage(api: widget.api, profiles: _profiles),
        ),
      );
      if (payload == null || !mounted) return;
      await _load();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      _openingCharacter = false;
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
        : RefreshIndicator(
            onRefresh: _load,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
              children: [
                _PageIntro(
                  icon: Icons.face_retouching_natural_outlined,
                  title: '角色空间',
                  subtitle: '管理你的数字人，随时完善个性与记忆。',
                  trailing: CircleAvatar(
                    backgroundColor: Theme.of(context).colorScheme.surface,
                    child: Text('${_characters.length}'),
                  ),
                ),
                const SizedBox(height: 14),
                if (_characters.isEmpty)
                  const _EmptyStateCard(
                    icon: Icons.person_add_alt_1_outlined,
                    title: '创建你的第一个数字人',
                    subtitle: '从名字和个性开始，之后还可以配置记忆与声音。',
                  )
                else
                  ..._characters.map((character) {
                    final profile = character['llmProfileName']?.toString();
                    final location = character['location']?.toString() ?? '';
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Card(
                        clipBehavior: Clip.antiAlias,
                        child: ListTile(
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 16,
                            vertical: 8,
                          ),
                          leading: CharacterAvatar(
                            api: widget.api,
                            url: character['avatarUrl'],
                          ),
                          title: Text(
                            character['name']?.toString() ?? '',
                            style: Theme.of(context).textTheme.titleSmall
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                          subtitle: Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(
                              '${profile?.isNotEmpty == true ? profile : '未配置 API'}${location.isNotEmpty ? ' · $location' : ''}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          trailing: const Icon(Icons.chevron_right),
                          onTap: () async {
                            await Navigator.of(context).push(
                              MaterialPageRoute<void>(
                                builder: (_) => _MemoriesPage(
                                  api: widget.api,
                                  character: character,
                                ),
                              ),
                            );
                            if (mounted) await _load();
                          },
                        ),
                      ),
                    );
                  }),
              ],
            ),
          ),
  );
}

class _CharacterEditorPage extends StatefulWidget {
  const _CharacterEditorPage({required this.api, required this.profiles});

  final YaojingServerApi api;

  final List<Map<String, dynamic>> profiles;

  @override
  State<_CharacterEditorPage> createState() => _CharacterEditorPageState();
}

class _CharacterEditorPageState extends State<_CharacterEditorPage> {
  final Map<String, dynamic> _voiceSettings = {
    'model': 'mimo-v2.5-tts',
    'voice': 'mimo_default',
    'language': 'Chinese',
    'format': 'wav',
    'description': '',
  };
  final _voiceDescription = TextEditingController();
  String _avatarUrl = '';
  bool _avatarUploading = false;
  bool _saving = false;
  String? _saveError;
  final _formKey = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _prompt = TextEditingController();
  final _relation = TextEditingController();
  final _preferences = TextEditingController();
  final _location = TextEditingController();
  final _appearance = TextEditingController();
  late String? _profileId = widget.profiles.isEmpty
      ? null
      : widget.profiles.first['id']?.toString();

  @override
  void dispose() {
    _name.dispose();
    _prompt.dispose();
    _relation.dispose();
    _preferences.dispose();
    _location.dispose();
    _appearance.dispose();
    _voiceDescription.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _saveError = null;
    });
    try {
      final saved = await widget.api.post('/characters', {
        'name': _name.text.trim(),
        'avatarUrl': _avatarUrl,
        'systemPrompt': _prompt.text,
        'userRelationship': _relation.text,
        'speakingPreferences': _preferences.text,
        'location': _location.text,
        'appearance': _appearance.text,
        'llmProfileId': _profileId,
        'contextLimit': 128000,
        'voice':
            {..._voiceSettings, 'description': _voiceDescription.text.trim()}
              ..removeWhere(
                (key, _) =>
                    key == 'voice' &&
                    _voiceSettings['model'] == 'mimo-v2.5-tts-voicedesign',
              ),
      });
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.of(context).pop(saved);
      }
    } catch (e) {
      if (mounted) setState(() => _saveError = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Widget _section({
    required BuildContext context,
    required IconData icon,
    required String title,
    required String description,
    required Widget child,
  }) {
    final colors = Theme.of(context).colorScheme;
    return Card(
      margin: EdgeInsets.zero,
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DecoratedBox(
                  decoration: BoxDecoration(
                    color: colors.primaryContainer,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: SizedBox(
                    width: 44,
                    height: 44,
                    child: Icon(icon, color: colors.onPrimaryContainer),
                  ),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 3),
                      Text(
                        description,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: colors.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 20),
            child,
          ],
        ),
      ),
    );
  }

  Widget _pair(Widget first, Widget second, {required bool wide}) => wide
      ? Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(child: first),
            const SizedBox(width: 14),
            Expanded(child: second),
          ],
        )
      : Column(children: [first, const SizedBox(height: 14), second]);

  InputDecoration _inputDecoration(
    String label, {
    String? hint,
    String? helper,
  }) => InputDecoration(
    labelText: label,
    hintText: hint,
    helperText: helper,
    border: const OutlineInputBorder(),
    alignLabelWithHint: true,
  );

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('新建数字人'),
      leading: IconButton(
        tooltip: '返回',
        onPressed: () => Navigator.of(context).maybePop(),
        icon: const Icon(Icons.arrow_back),
      ),
    ),
    body: LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 680;
        return Form(
          key: _formKey,
          child: ListView(
            padding: EdgeInsets.symmetric(
              horizontal: wide ? 32 : 16,
              vertical: 20,
            ),
            children: [
              Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 860),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_saveError != null)
                        Text(
                          _saveError!,
                          style: TextStyle(
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                      if (_saving) const LinearProgressIndicator(),
                      Container(
                        padding: const EdgeInsets.all(24),
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                            colors: [
                              Theme.of(context).colorScheme.primaryContainer,
                              Theme.of(context).colorScheme.tertiaryContainer,
                            ],
                          ),
                          borderRadius: BorderRadius.circular(24),
                        ),
                        child: Row(
                          children: [
                            SizedBox(
                              width: 92,
                              child: CharacterAvatarEditor(
                                api: widget.api,
                                url: _avatarUrl,
                                compact: true,
                                onBusyChanged: (busy) =>
                                    setState(() => _avatarUploading = busy),
                                onChanged: (url) async {
                                  setState(() => _avatarUrl = url);
                                },
                              ),
                            ),
                            const SizedBox(width: 18),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '从一个名字开始',
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleLarge
                                        ?.copyWith(fontWeight: FontWeight.w700),
                                  ),
                                  const SizedBox(height: 4),
                                  Text(
                                    '先定义核心个性，其余细节可以以后再补充。',
                                    style: Theme.of(
                                      context,
                                    ).textTheme.bodyMedium,
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 18),
                      _section(
                        context: context,
                        icon: Icons.badge_outlined,
                        title: '基本信息',
                        description: '给你的新伙伴一个名字和生活背景。',
                        child: _pair(
                          TextFormField(
                            controller: _name,
                            textCapitalization: TextCapitalization.words,
                            decoration: _inputDecoration(
                              '名称',
                              hint: '例如：小月',
                              helper: '必填',
                            ),
                            validator: (value) =>
                                value == null || value.trim().isEmpty
                                ? '请为数字人填写名称。'
                                : null,
                          ),
                          TextFormField(
                            controller: _location,
                            decoration: _inputDecoration('所在地', hint: '例如：上海'),
                          ),
                          wide: wide,
                        ),
                      ),
                      const SizedBox(height: 14),
                      _section(
                        context: context,
                        icon: Icons.favorite_outline,
                        title: '个性设定',
                        description: '添加背景与互动线索，让对话更有温度。',
                        child: Column(
                          children: [
                            TextFormField(
                              controller: _prompt,
                              minLines: 3,
                              maxLines: 7,
                              decoration: _inputDecoration(
                                '人设提示词',
                                hint: '描述性格、经历、语气或希望遵守的边界',
                              ),
                            ),
                            const SizedBox(height: 14),
                            _pair(
                              TextFormField(
                                controller: _relation,
                                decoration: _inputDecoration(
                                  '与你的关系',
                                  hint: '例如：青梅竹马',
                                ),
                              ),
                              TextFormField(
                                controller: _preferences,
                                decoration: _inputDecoration(
                                  '说话偏好',
                                  hint: '例如：轻松、直接',
                                ),
                              ),
                              wide: wide,
                            ),
                            const SizedBox(height: 14),
                            TextFormField(
                              controller: _appearance,
                              minLines: 1,
                              maxLines: 3,
                              decoration: _inputDecoration(
                                '外貌设定',
                                hint: '可选：描述外观特征',
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 14),
                      _section(
                        context: context,
                        icon: Icons.cloud_outlined,
                        title: '模型配置（选填）',
                        description: '可以先保存角色，稍后再关联 LLM API 配置。',
                        child: widget.profiles.isEmpty
                            ? Text(
                                '目前没有可用配置；创建角色后可在详情页关联。',
                                style: Theme.of(context).textTheme.bodyMedium,
                              )
                            : DropdownButtonFormField<String>(
                                key: const ValueKey('character-llm-profile'),
                                initialValue: _profileId,
                                isExpanded: true,
                                decoration: _inputDecoration('LLM API 配置'),
                                items: [
                                  const DropdownMenuItem<String>(
                                    value: null,
                                    child: Text('暂不关联'),
                                  ),
                                  ...widget.profiles.map(
                                    (profile) => DropdownMenuItem<String>(
                                      value: profile['id']?.toString(),
                                      child: Text(
                                        profile['name']?.toString() ?? '未命名',
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                  ),
                                ],
                                onChanged: (value) =>
                                    setState(() => _profileId = value),
                              ),
                      ),
                      const SizedBox(height: 14),
                      _section(
                        context: context,
                        icon: Icons.record_voice_over_outlined,
                        title: '角色声音',
                        description: '五项设置仅属于此角色。服务地址与 API 密钥在媒体服务中统一配置。',
                        child: Column(
                          children: [
                            for (final entry
                                in <String, (String, List<String>)>{
                                  'model': (
                                    '语音模型',
                                    [
                                      'mimo-v2.5-tts',
                                      'mimo-v2.5-tts-voicedesign',
                                    ],
                                  ),
                                  if (_voiceSettings['model'] ==
                                      'mimo-v2.5-tts')
                                    'voice': (
                                      '预设音色',
                                      [
                                        'mimo_default',
                                        '冰糖',
                                        '茉莉',
                                        '苏打',
                                        '白桦',
                                        'Mia',
                                        'Chloe',
                                        'Milo',
                                        'Dean',
                                      ],
                                    ),
                                  'language': (
                                    'TTS 语言',
                                    [
                                      'Chinese',
                                      'English',
                                      'Japanese',
                                      'Korean',
                                      'auto',
                                    ],
                                  ),
                                  'format': (
                                    '音频格式',
                                    ['wav', 'mp3', 'pcm', 'pcm16'],
                                  ),
                                }.entries)
                              Padding(
                                padding: const EdgeInsets.only(bottom: 14),
                                child: DropdownButtonFormField<String>(
                                  key: ValueKey('new-voice-${entry.key}'),
                                  initialValue:
                                      _voiceSettings[entry.key] as String,
                                  isExpanded: true,
                                  decoration: _inputDecoration(entry.value.$1),
                                  items: entry.value.$2
                                      .map(
                                        (value) => DropdownMenuItem(
                                          value: value,
                                          child: Text(value),
                                        ),
                                      )
                                      .toList(),
                                  onChanged: _saving
                                      ? null
                                      : (value) => setState(
                                          () => _voiceSettings[entry.key] =
                                              value!,
                                        ),
                                ),
                              ),
                            TextField(
                              controller: _voiceDescription,
                              enabled: !_saving,
                              minLines: 2,
                              maxLines: 4,
                              decoration: _inputDecoration(
                                '声音描述',
                                hint: '声音设计模型必填；预设音色可选风格描述',
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        );
      },
    ),
    bottomNavigationBar: SafeArea(
      top: false,
      child: Container(
        decoration: BoxDecoration(
          color: Theme.of(context).colorScheme.surface,
          border: Border(
            top: BorderSide(
              color: Theme.of(context).colorScheme.outlineVariant,
            ),
          ),
        ),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
        child: Center(
          heightFactor: 1,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 860),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                TextButton(
                  onPressed: () => Navigator.of(context).maybePop(),
                  child: const Text('取消'),
                ),
                const SizedBox(width: 10),
                FilledButton.icon(
                  onPressed: _avatarUploading || _saving ? null : _save,
                  icon: const Icon(Icons.check),
                  label: const Text('保存'),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

const _memoryScopes = {'private': '私聊', 'group': '群聊', 'shared': '共享'};

class _MemoriesPage extends StatefulWidget {
  const _MemoriesPage({required this.api, required this.character});
  final YaojingServerApi api;
  final Map<String, dynamic> character;

  @override
  State<_MemoriesPage> createState() => _MemoriesPageState();
}

class _MemoriesPageState extends State<_MemoriesPage> {
  int _loadRevision = 0;
  late bool _memoryEnabled = widget.character['memoryEnabled'] != false;
  bool _busy = false;
  List<Map<String, dynamic>> _memories = [];
  List<Map<String, dynamic>> _conversations = [];
  bool _loading = true;
  String? _error;
  String get _path =>
      '/characters/${Uri.encodeComponent(widget.character['id'].toString())}/memories';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final revision = ++_loadRevision;
    try {
      final values = await Future.wait([
        widget.api.get(_path),
        widget.api.get('/conversations'),
      ]);
      if (!mounted || revision != _loadRevision) return;
      setState(() {
        _memories = _items(values[0]['items']);
        _conversations = _items(values[1]['items'])
            .where(
              (conversation) => _items(
                conversation['members'],
              ).any((member) => member['id'] == widget.character['id']),
            )
            .toList();
        _error = null;
      });
    } catch (error) {
      if (mounted && revision == _loadRevision) {
        setState(() => _error = error.toString());
      }
    } finally {
      if (mounted && revision == _loadRevision) {
        setState(() => _loading = false);
      }
    }
  }

  String _scopeLabel(Map<String, dynamic> memory) {
    final scope = memory['scope'];
    final id = memory['conversationId'];
    final title = id == null
        ? (scope == 'shared' ? '所有对话' : '全部私聊')
        : _conversations.firstWhere(
            (conversation) => conversation['id'] == id,
            orElse: () => {'title': id},
          )['title'];
    return '${_memoryScopes[scope] ?? scope} · $title';
  }

  Future<void> _mutate(Future<void> Function() action) async {
    if (_busy) return;
    _loadRevision++;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _setEnabled(bool value) => _mutate(() async {
    final result = await widget.api.put(
      '/characters/${Uri.encodeComponent(widget.character['id'].toString())}',
      {'memoryEnabled': value},
    );
    if (mounted) {
      setState(() => _memoryEnabled = result['memoryEnabled'] == true);
    }
  });

  Future<void> _associateLlmProfile() async {
    try {
      final response = await widget.api.get('/llm-api-profiles');
      if (!mounted) return;
      final profiles = _items(response['items']);
      if (profiles.isEmpty) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('请先在设置中新增 LLM API 配置。')));
        return;
      }
      var selected = widget.character['llmProfileId']?.toString();
      if (!profiles.any((profile) => profile['id']?.toString() == selected)) {
        selected = profiles.first['id']?.toString();
      }
      final profileId = await Navigator.of(context).push<String>(
        MaterialPageRoute(
          builder: (_) => SelectionConfigurationPage(
            title: '关联 LLM API 配置',
            items: profiles,
            initial: {if (selected != null) selected},
            saveLabel: '关联',
            onSave: (ids) async {
              final id = ids.single;
              await widget.api.put(
                '/characters/${Uri.encodeComponent(widget.character['id'].toString())}',
                {'llmProfileId': id},
              );
              return id;
            },
          ),
        ),
      );
      if (!mounted || profileId == null) return;
      widget.character['llmProfileId'] = profileId;
      widget.character['llmProfileName'] = profiles.firstWhere(
        (profile) => profile['id']?.toString() == profileId,
      )['name'];
      if (mounted) {
        setState(() {});
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('LLM API 配置已关联。')));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  Future<void> _editVoice() async {
    try {
      final current = await widget.api.get(
        '/characters/${Uri.encodeComponent(widget.character['id'].toString())}/voice',
      );
      if (!mounted) return;
      final saved = await Navigator.of(context).push<bool>(
        MaterialPageRoute(
          builder: (_) => _CharacterVoicePage(
            api: widget.api,
            character: widget.character,
            settings: current,
          ),
        ),
      );
      if (mounted && saved == true) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('该数字人的语音设置已保存。')));
      }
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    }
  }

  Future<void> _edit([Map<String, dynamic>? memory]) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => _MemoryEditor(
          api: widget.api,
          path: _path,
          conversations: _conversations,
          memory: memory,
        ),
      ),
    );
    if (mounted && saved == true) await _load();
  }

  Future<void> _pin(Map<String, dynamic> memory) => _mutate(() async {
    await widget.api.put(
      '$_path/${Uri.encodeComponent(memory['id'].toString())}',
      {'pinned': memory['pinned'] != true},
    );
    if (mounted) await _load();
  });

  Future<void> _delete(Map<String, dynamic> memory) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('删除这条记忆？'),
        content: Text(memory['content']?.toString() ?? ''),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    await _mutate(() async {
      await widget.api.delete(
        '$_path/${Uri.encodeComponent(memory['id'].toString())}',
      );
      if (mounted) await _load();
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text('${widget.character['name']} · 记忆'),
      actions: [
        TextButton.icon(
          icon: const Icon(Icons.photo_library_outlined),
          label: const Text('相册'),
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => CharacterAlbumPage(
                api: widget.api,
                character: widget.character,
              ),
            ),
          ),
        ),
        IconButton(
          tooltip: '新增记忆',
          onPressed: _loading || _busy ? null : _edit,
          icon: const Icon(Icons.add),
        ),
        IconButton(
          tooltip: '刷新记忆',
          onPressed: _load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: Column(
      children: [
        SwitchListTile(
          title: const Text('启用记忆'),
          subtitle: const Text('关闭后不向模型提供记忆；已有记忆仍保留。'),
          value: _memoryEnabled,
          onChanged: _loading || _busy ? null : _setEnabled,
        ),
        ListTile(
          dense: true,
          title: const Text('人设提示词'),
          leading: SizedBox(
            width: 92,
            child: CharacterAvatarEditor(
              api: widget.api,
              compact: true,
              url: widget.character['avatarUrl'],
              onChanged: (url) async {
                final result = await widget.api.put(
                  '/characters/${Uri.encodeComponent(widget.character['id'].toString())}',
                  {'avatarUrl': url},
                );
                if (mounted) {
                  setState(
                    () => widget.character['avatarUrl'] = result['avatarUrl'],
                  );
                }
              },
            ),
          ),
          onTap: () async {
            final saved = await Navigator.of(context).push<bool>(
              MaterialPageRoute(
                builder: (_) => CharacterPromptEditorPage(
                  api: widget.api,
                  character: widget.character,
                ),
              ),
            );
            if (saved == true && mounted) setState(() {});
          },
        ),
        ListTile(
          leading: const Icon(Icons.cloud_outlined),
          title: const Text('LLM API 配置'),
          subtitle: Text(
            widget.character['llmProfileName']?.toString() ?? '未关联，可稍后设置',
          ),
          trailing: const Icon(Icons.chevron_right),
          onTap: _associateLlmProfile,
        ),
        ListTile(
          leading: const Icon(Icons.record_voice_over_outlined),
          title: const Text('语音语言与音色'),
          subtitle: const Text('单独配置该数字人的 TTS 语言、音色和风格'),
          trailing: const Icon(Icons.chevron_right),
          onTap: _editVoice,
        ),
        if (_error != null)
          MaterialBanner(
            content: Text(_error!),
            actions: [TextButton(onPressed: _load, child: const Text('重试'))],
          ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _memories.isEmpty
              ? Center(child: Text(_error == null ? '暂无记忆。' : '无法加载记忆，请重试。'))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView.builder(
                    itemCount: _memories.length,
                    itemBuilder: (context, index) {
                      final memory = _memories[index];
                      return ListTile(
                        onTap: _busy ? null : () => _edit(memory),
                        title: Text(memory['content']?.toString() ?? ''),
                        subtitle: Text(_scopeLabel(memory)),
                        leading: IconButton(
                          tooltip: memory['pinned'] == true ? '取消置顶' : '置顶',
                          onPressed: _busy ? null : () => _pin(memory),
                          icon: Icon(
                            memory['pinned'] == true
                                ? Icons.push_pin
                                : Icons.push_pin_outlined,
                          ),
                        ),
                        trailing: IconButton(
                          tooltip: '删除记忆',
                          onPressed: _busy ? null : () => _delete(memory),
                          icon: const Icon(Icons.delete_outline),
                        ),
                      );
                    },
                  ),
                ),
        ),
      ],
    ),
  );
}

class _CharacterVoicePage extends StatefulWidget {
  const _CharacterVoicePage({
    required this.api,
    required this.character,
    required this.settings,
  });

  final YaojingServerApi api;
  final Map<String, dynamic> character;
  final Map<String, dynamic> settings;

  @override
  State<_CharacterVoicePage> createState() => _CharacterVoicePageState();
}

class _CharacterVoicePageState extends State<_CharacterVoicePage> {
  late final _description = TextEditingController(
    text: widget.settings['description']?.toString() ?? '',
  );
  late String _model = widget.settings['model']?.toString() ?? 'mimo-v2.5-tts';
  late String _voice = widget.settings['voice']?.toString() ?? 'mimo_default';
  late String _language = widget.settings['language']?.toString() ?? 'Chinese';
  late String _format = widget.settings['format']?.toString() ?? 'wav';
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.put(
        '/characters/${Uri.encodeComponent(widget.character['id'].toString())}/voice',
        {
          'model': _model,
          if (_model == 'mimo-v2.5-tts') 'voice': _voice,
          'language': _language,
          'format': _format,
          'description': _description.text.trim(),
        },
      );
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.pop(context, true);
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    title: Text('${widget.character['name'] ?? '数字人'} · 语音设置'),
    content: SizedBox(
      width: 440,
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('此角色独立保存模型、音色、语言、格式和声音描述；服务地址与密钥在媒体服务中统一配置。'),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: _language,
              decoration: const InputDecoration(labelText: 'TTS 语言'),
              items: const ['Chinese', 'English', 'Japanese', 'Korean', 'auto']
                  .map(
                    (language) => DropdownMenuItem(
                      value: language,
                      child: Text(language),
                    ),
                  )
                  .toList(),
              onChanged: _saving
                  ? null
                  : (value) => setState(() => _language = value!),
            ),
            DropdownButtonFormField<String>(
              initialValue: _model,
              decoration: const InputDecoration(labelText: '语音模型'),
              items: const [
                DropdownMenuItem(
                  value: 'mimo-v2.5-tts',
                  child: Text('MiMo TTS'),
                ),
                DropdownMenuItem(
                  value: 'mimo-v2.5-tts-voicedesign',
                  child: Text('MiMo Voice Design'),
                ),
              ],
              onChanged: _saving
                  ? null
                  : (value) => setState(() => _model = value!),
            ),
            if (_model == 'mimo-v2.5-tts')
              DropdownButtonFormField<String>(
                initialValue: _voice,
                decoration: const InputDecoration(labelText: '预设音色'),
                items:
                    const [
                          'mimo_default',
                          '冰糖',
                          '茉莉',
                          '苏打',
                          '白桦',
                          'Mia',
                          'Chloe',
                          'Milo',
                          'Dean',
                        ]
                        .map(
                          (voice) => DropdownMenuItem(
                            value: voice,
                            child: Text(voice),
                          ),
                        )
                        .toList(),
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _voice = value!),
              ),
            DropdownButtonFormField<String>(
              initialValue: _format,
              decoration: const InputDecoration(labelText: '音频格式'),
              items: const ['wav', 'mp3', 'pcm', 'pcm16']
                  .map(
                    (format) =>
                        DropdownMenuItem(value: format, child: Text(format)),
                  )
                  .toList(),
              onChanged: _saving
                  ? null
                  : (value) => setState(() => _format = value!),
            ),
            TextField(
              controller: _description,
              enabled: !_saving,
              minLines: 2,
              maxLines: 4,
              decoration: InputDecoration(
                labelText: _model == 'mimo-v2.5-tts-voicedesign'
                    ? '音色描述（必填）'
                    : '可选语音风格描述',
              ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
          ],
        ),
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

class _MemoryEditor extends StatefulWidget {
  const _MemoryEditor({
    required this.api,
    required this.path,
    required this.conversations,
    this.memory,
  });
  final YaojingServerApi api;
  final String path;
  final List<Map<String, dynamic>> conversations;
  final Map<String, dynamic>? memory;

  @override
  State<_MemoryEditor> createState() => _MemoryEditorState();
}

class _MemoryEditorState extends State<_MemoryEditor> {
  final _form = GlobalKey<FormState>();
  late final _content = TextEditingController(
    text: widget.memory?['content']?.toString() ?? '',
  );
  late bool _pinned = widget.memory?['pinned'] == true;
  bool _saving = false;
  String? _error;
  late String _scope = widget.memory?['scope']?.toString() ?? 'private';
  late String? _conversationId = widget.memory?['conversationId']?.toString();

  @override
  void dispose() {
    _content.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_form.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final memory = widget.memory;
      final payload = {
        'content': _content.text.trim(),
        'scope': _scope,
        'conversationId': _conversationId,
        'pinned': _pinned,
        if (memory != null &&
            (memory['scope'] != _scope ||
                memory['conversationId'] != _conversationId))
          'sourceMessageId': null,
      };
      if (memory == null) {
        await widget.api.post(widget.path, payload);
      } else {
        await widget.api.put(
          '${widget.path}/${Uri.encodeComponent(memory['id'].toString())}',
          payload,
        );
      }
      // A popped route stays mounted during its reverse animation.
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.pop(context, true);
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    title: Text(widget.memory == null ? '新增记忆' : '编辑记忆'),
    content: SizedBox(
      width: 500,
      child: SingleChildScrollView(
        child: Form(
          key: _form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextFormField(
                controller: _content,
                enabled: !_saving,
                minLines: 3,
                maxLines: 8,
                decoration: const InputDecoration(labelText: '记忆内容'),
                validator: (value) =>
                    value == null ||
                        value.trim().isEmpty ||
                        value.trim().length > 8000
                    ? '请输入 1–8000 字的记忆。'
                    : null,
              ),
              DropdownButtonFormField<String>(
                key: const ValueKey('memory-scope'),
                initialValue: _scope,
                decoration: const InputDecoration(labelText: '记忆范围'),
                items: _memoryScopes.entries
                    .map(
                      (entry) => DropdownMenuItem(
                        value: entry.key,
                        child: Text(entry.value),
                      ),
                    )
                    .toList(),
                onChanged: _saving
                    ? null
                    : (value) => setState(() {
                        _scope = value!;
                        _conversationId = null;
                      }),
              ),
              if (_scope == 'shared')
                const Text('共享记忆会用于该数字人的所有对话。')
              else
                DropdownButtonFormField<String>(
                  key: ValueKey('memory-conversation-$_scope'),
                  initialValue: _conversationId,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: _scope == 'group' ? '所属群聊' : '所属私聊',
                  ),
                  hint: Text(_scope == 'group' ? '请选择群聊' : '全部私聊'),
                  items: [
                    if (_scope == 'private')
                      const DropdownMenuItem<String>(
                        value: null,
                        child: Text('全部私聊'),
                      ),
                    ...widget.conversations
                        .where((conversation) => conversation['type'] == _scope)
                        .map(
                          (conversation) => DropdownMenuItem<String>(
                            value: conversation['id'].toString(),
                            child: Text(
                              conversation['title']?.toString() ??
                                  conversation['id'].toString(),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ),
                  ],
                  validator: (value) =>
                      _scope == 'group' && value == null ? '请选择所属群聊。' : null,
                  onChanged: _saving
                      ? null
                      : (value) => setState(() => _conversationId = value),
                ),
              SwitchListTile(
                title: const Text('置顶'),
                value: _pinned,
                onChanged: _saving
                    ? null
                    : (value) => setState(() => _pinned = value),
              ),
              if (_error != null)
                Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
            ],
          ),
        ),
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

  Future<void> _addProfile([Map<String, dynamic>? profile]) async {
    final saved = await Navigator.of(context).push<Map<String, dynamic>>(
      MaterialPageRoute(
        builder: (_) => LlmProfileEditorPage(api: widget.api, profile: profile),
      ),
    );
    if (!mounted || saved == null) return;
    await _load();
  }

  Future<void> _models(Map<String, dynamic> profile) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => LlmModelsPage(api: widget.api, profile: profile),
      ),
    );
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('设置')),
    body: _loading
        ? const Center(child: CircularProgressIndicator())
        : ListView(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
            children: [
              const _PageIntro(
                icon: Icons.tune_outlined,
                title: '服务与设置',
                subtitle: '管理连接、模型与媒体服务，保持你的对话随时就绪。',
              ),
              const SizedBox(height: 18),
              Card(
                child: ListTile(
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 18,
                    vertical: 8,
                  ),
                  leading: CircleAvatar(
                    backgroundColor: Theme.of(
                      context,
                    ).colorScheme.primaryContainer,
                    child: Icon(
                      Icons.dns_outlined,
                      color: Theme.of(context).colorScheme.primary,
                    ),
                  ),
                  title: const Text('服务器'),
                  subtitle: Text(widget.api.baseUrl ?? '未设置'),
                  trailing: const Icon(Icons.verified_user_outlined),
                ),
              ),
              const SizedBox(height: 20),
              Padding(
                padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
                child: Text(
                  '服务配置',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              Card(
                clipBehavior: Clip.antiAlias,
                child: ListTile(
                  leading: const Icon(Icons.perm_media_outlined),
                  title: const Text('媒体服务配置'),
                  subtitle: const Text('Latent 图片生成 · MiMo 语音合成'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => _MediaConfigsPage(api: widget.api),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Card(
                clipBehavior: Clip.antiAlias,
                child: ListTile(
                  leading: const Icon(Icons.cloud_outlined),
                  title: const Text('LLM API 配置'),
                  subtitle: const Text('密钥只保存在服务器端'),
                  trailing: IconButton(
                    tooltip: '新增 LLM API',
                    onPressed: _addProfile,
                    icon: const Icon(Icons.add),
                  ),
                ),
              ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    _error!,
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ),
              ..._profiles.map(
                (profile) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.cloud_outlined),
                    onTap: () => _addProfile(profile),
                    title: Text(profile['name']?.toString() ?? ''),
                    subtitle: Text(
                      '${profile['baseUrl'] ?? ''}\n${profile['defaultModel'] ?? ''} · ${profile['hasApiKey'] == true ? '密钥已保存' : '缺少密钥'}',
                    ),
                    isThreeLine: true,
                    trailing: IconButton(
                      tooltip: '获取模型列表',
                      icon: const Icon(Icons.refresh),
                      onPressed: () => _models(profile),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 20),
              ListTile(
                leading: const Icon(Icons.info_outline),
                title: const Text('关于妖精打架'),
                subtitle: const Text('版本信息与 GitHub 更新'),
                trailing: const Icon(Icons.chevron_right),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => const YaojingAboutPage(),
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

class YaojingAboutPage extends StatefulWidget {
  const YaojingAboutPage({super.key, this.checker});
  final YaojingReleaseChecker? checker;

  @override
  State<YaojingAboutPage> createState() => _YaojingAboutPageState();
}

class _YaojingAboutPageState extends State<YaojingAboutPage> {
  late final _checker = widget.checker ?? YaojingReleaseChecker();
  String _version = '…';
  YaojingReleaseInfo? _release;
  bool _checking = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _checkLatest();
  }

  @override
  void dispose() {
    _checker.close();
    super.dispose();
  }

  Future<void> _checkLatest() async {
    setState(() {
      _checking = true;
      _error = null;
      _release = null;
    });
    try {
      final package = await PackageInfo.fromPlatform();
      if (!mounted) return;
      setState(() => _version = package.version);
      final release = await _checker.check(currentVersion: package.version);
      if (mounted) setState(() => _release = release);
    } catch (error) {
      if (mounted) {
        setState(
          () => _error = error is YaojingReleaseCheckException
              ? error.toString()
              : '暂时无法检查更新，请稍后重试，或手动查看 GitHub Release。',
        );
      }
    } finally {
      if (mounted) setState(() => _checking = false);
    }
  }

  Future<void> _openDownload() async {
    final url = _release?.downloadUrl;
    if (url == null) return;
    final uri = Uri.tryParse(url);
    if (uri == null ||
        uri.scheme != 'https' ||
        !await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('无法打开下载页面。')));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('关于'),
      actions: [
        IconButton(
          tooltip: '检查更新',
          onPressed: _checking ? null : _checkLatest,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ListView(
      padding: const EdgeInsets.all(24),
      children: [
        const Icon(Icons.auto_awesome, size: 56),
        const SizedBox(height: 12),
        Text(
          '妖精打架',
          textAlign: TextAlign.center,
          style: Theme.of(context).textTheme.headlineSmall,
        ),
        const SizedBox(height: 8),
        Center(child: Text('当前版本：$_version')),
        const SizedBox(height: 20),
        if (_checking) const Center(child: CircularProgressIndicator()),
        if (_error != null) ...[
          Text(_error!, textAlign: TextAlign.center),
          Center(
            child: TextButton(onPressed: _checkLatest, child: const Text('重试')),
          ),
        ],
        if (!_checking && _error == null && _release != null) ...[
          Center(
            child: Text(
              _release!.isNewer
                  ? '发现新版本：${_release!.name} (${_release!.tagName})'
                  : '已是最新版本 (${_release!.tagName})',
              textAlign: TextAlign.center,
            ),
          ),
          if (_release!.isNewer) ...[
            const SizedBox(height: 12),
            FilledButton.icon(
              onPressed: _openDownload,
              icon: const Icon(Icons.download),
              label: const Text('下载 / 更新'),
            ),
          ],
        ],
        TextButton.icon(
          onPressed: () => launchUrl(
            Uri.parse(
              _release?.releaseUrl ?? YaojingReleaseChecker.manualReleaseUrl,
            ),
            mode: LaunchMode.externalApplication,
          ),
          icon: const Icon(Icons.open_in_new),
          label: const Text('查看 GitHub Release'),
        ),
      ],
    ),
  );
}

class _MediaConfigsPage extends StatefulWidget {
  const _MediaConfigsPage({required this.api});
  final YaojingServerApi api;

  @override
  State<_MediaConfigsPage> createState() => _MediaConfigsPageState();
}

class _MediaConfigsPageState extends State<_MediaConfigsPage> {
  List<Map<String, dynamic>> _configs = [];
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await widget.api.get('/media-configs');
      if (mounted) {
        setState(() {
          _configs = _items(result['items']);
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _edit(String provider) async {
    final current = _configs.firstWhere(
      (item) => item['provider'] == provider,
      orElse: () => {'provider': provider},
    );
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => _MediaConfigPage(api: widget.api, config: current),
      ),
    );
    if (mounted && saved == true) await _load();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: const Text('媒体服务配置'),
      actions: [IconButton(onPressed: _load, icon: const Icon(Icons.refresh))],
    ),
    body: _loading
        ? const Center(child: CircularProgressIndicator())
        : ListView(
            padding: const EdgeInsets.all(12),
            children: [
              if (_error != null)
                MaterialBanner(
                  content: Text(_error!),
                  actions: [
                    TextButton(onPressed: _load, child: const Text('重试')),
                  ],
                ),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.image_outlined),
                  title: const Text('图片生成 · Latent'),
                  subtitle: Text(
                    _configs.firstWhere(
                              (item) => item['provider'] == 'latent',
                              orElse: () => const <String, dynamic>{},
                            )['hasApiKey'] ==
                            true
                        ? 'API 密钥已保存在服务器'
                        : '尚未配置 API 密钥',
                  ),
                  trailing: const Icon(Icons.edit_outlined),
                  onTap: () => _edit('latent'),
                ),
              ),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.record_voice_over_outlined),
                  title: const Text('语音合成 · MiMo'),
                  subtitle: Text(
                    _configs.firstWhere(
                              (item) => item['provider'] == 'mimo',
                              orElse: () => const <String, dynamic>{},
                            )['hasApiKey'] ==
                            true
                        ? 'API 密钥已保存在服务器'
                        : '尚未配置 API 密钥',
                  ),
                  trailing: const Icon(Icons.edit_outlined),
                  onTap: () => _edit('mimo'),
                ),
              ),
              const Padding(
                padding: EdgeInsets.all(12),
                child: Text('密钥仅发送到你的服务器并由服务器加密保存。'),
              ),
            ],
          ),
  );
}

class _MediaConfigPage extends StatefulWidget {
  const _MediaConfigPage({required this.config, required this.api});
  final YaojingServerApi api;
  final Map<String, dynamic> config;

  @override
  State<_MediaConfigPage> createState() => _MediaConfigPageState();
}

class _MediaConfigPageState extends State<_MediaConfigPage> {
  final _form = GlobalKey<FormState>();
  late final _baseUrl = TextEditingController(
    text:
        widget.config['baseUrl']?.toString() ??
        (widget.config['provider'] == 'mimo'
            ? 'https://api.xiaomimimo.com/v1'
            : 'https://latent.moe'),
  );
  final _apiKey = TextEditingController();
  String? _error;
  bool _saving = false;
  bool get _latent => widget.config['provider'] == 'latent';

  @override
  void dispose() {
    _baseUrl.dispose();
    _apiKey.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving || !_form.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await widget.api.put('/media-configs/${widget.config['provider']}', {
        'baseUrl': _baseUrl.text.trim(),
        if (_apiKey.text.trim().isNotEmpty) 'apiKey': _apiKey.text.trim(),
      });
      if (mounted && ModalRoute.of(context)?.isCurrent == true) {
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => ConfigurationPage(
    title: Text(_latent ? '图片生成 · Latent' : '语音合成 · MiMo'),
    content: SizedBox(
      width: 480,
      child: SingleChildScrollView(
        child: Form(
          key: _form,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextFormField(
                controller: _baseUrl,
                enabled: !_saving,
                keyboardType: TextInputType.url,
                decoration: const InputDecoration(labelText: 'Base URL'),
                validator: (value) =>
                    value == null || !value.startsWith('https://')
                    ? '请输入 HTTPS 地址。'
                    : null,
              ),
              TextField(
                controller: _apiKey,
                enabled: !_saving,
                obscureText: true,
                decoration: InputDecoration(
                  labelText: 'API Key',
                  helperText: widget.config['hasApiKey'] == true
                      ? '留空以保留当前密钥'
                      : '请填写服务商密钥',
                ),
              ),
              if (_error != null)
                Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
            ],
          ),
        ),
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

class _StatsPage extends StatefulWidget {
  const _StatsPage({required this.api});
  final YaojingServerApi api;
  @override
  State<_StatsPage> createState() => _StatsPageState();
}

class _StatsPageState extends State<_StatsPage> {
  Map<String, dynamic> _stats = {};
  List<Map<String, dynamic>> _characterStats = [];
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
        widget.api.get('/stats'),
        widget.api.get('/characters'),
      ]);
      final characters = _items(values[1]['items']);
      final perCharacter = await Future.wait(
        characters.map((character) async {
          final stats = await widget.api.get(
            '/stats?characterId=${Uri.encodeComponent(character['id'].toString())}',
          );
          return {'character': character, ...stats};
        }),
      );
      if (mounted) {
        setState(() {
          _stats = values[0];
          _characterStats = perCharacter;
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
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
                children: [
                  const _PageIntro(
                    icon: Icons.insights_outlined,
                    title: '使用概览',
                    subtitle: '回顾对话、图片生成与模型调用情况。',
                  ),
                  const SizedBox(height: 16),
                  Wrap(
                    alignment: WrapAlignment.center,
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
                  if (_characterStats.isNotEmpty) ...[
                    const SizedBox(height: 20),
                    Text(
                      '按数字人统计',
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    const SizedBox(height: 8),
                    for (final entry in _characterStats)
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(12),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                entry['character']?['name']?.toString() ??
                                    '未命名数字人',
                                style: Theme.of(context).textTheme.titleSmall,
                              ),
                              const SizedBox(height: 8),
                              Wrap(
                                alignment: WrapAlignment.center,
                                spacing: 8,
                                runSpacing: 8,
                                children: [
                                  _StatCard(
                                    title: '对话轮次',
                                    value: '${entry['dialogueRounds'] ?? 0}',
                                    icon: Icons.chat,
                                  ),
                                  _StatCard(
                                    title: '生图次数',
                                    value: '${entry['imageRequests'] ?? 0}',
                                    icon: Icons.image,
                                  ),
                                  _StatCard(
                                    title: 'Token 消耗',
                                    value: '${entry['totalTokens'] ?? 0}',
                                    icon: Icons.data_usage,
                                  ),
                                  _StatCard(
                                    title: 'API 请求',
                                    value: '${entry['apiRequests'] ?? 0}',
                                    icon: Icons.swap_horiz,
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                  ],
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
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
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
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
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return SizedBox(
      width: 160,
      child: Card(
        color: colors.surfaceContainerLow,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.primaryContainer,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: SizedBox(
                  width: 38,
                  height: 38,
                  child: Icon(icon, color: colors.primary, size: 20),
                ),
              ),
              const SizedBox(height: 10),
              Text(
                value,
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                title,
                textAlign: TextAlign.center,
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  color: colors.onSurfaceVariant,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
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
  final _audioPlayer = AudioPlayer();
  StreamIterator<Map<String, dynamic>>? _messageEvents;
  List<Map<String, dynamic>> _messages = [];
  List<Map<String, dynamic>> _members = [];
  String? _speakerId;
  bool _sending = false;
  bool _mediaBusy = false;
  String? _pendingImageTask;
  String _groupMode = 'manual';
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
    unawaited(_audioPlayer.dispose());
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

  Future<Map<String, dynamic>> _waitForMediaTask(
    Map<String, dynamic> task,
  ) async {
    var current = task;
    for (var attempt = 0; attempt < 120; attempt++) {
      final status = current['status']?.toString();
      if (status == 'succeeded') return current;
      if (const {
        'failed',
        'cancelled',
        'uncertain',
        'timed_out',
      }.contains(status)) {
        throw StateError(current['error']?.toString() ?? '媒体任务失败。');
      }
      await Future<void>.delayed(const Duration(seconds: 1));
      if (!mounted) throw StateError('页面已关闭。');
      current = await widget.api.get('/media-tasks/${current['id']}');
    }
    throw StateError('媒体任务等待超时，可稍后重试。');
  }

  Future<void> _createImage() async {
    if (_mediaBusy) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ImagePromptEditorPage(onGenerate: _generateImage),
      ),
    );
  }

  Future<void> _generateImage(String prompt) async {
    if (!mounted || _mediaBusy) return;
    setState(() => _mediaBusy = true);
    try {
      if (_pendingImageTask != null) {
        await _publishImage();
        return;
      }
      final accepted = await widget.api.post(
        '/media-tasks/images',
        {'prompt': prompt.trim(), 'characterId': _speakerId},
        headers: {'Idempotency-Key': const Uuid().v4()},
      );
      final task = await _waitForMediaTask(accepted);
      final mediaUrl = task['mediaUrl']?.toString();
      if (mediaUrl == null || !mediaUrl.startsWith('/api/v1/media/')) {
        throw StateError('图片任务没有返回有效的媒体地址。');
      }
      _pendingImageTask = task['id'].toString();
      await _publishImage();
    } finally {
      if (mounted) setState(() => _mediaBusy = false);
    }
  }

  Future<void> _publishImage() async {
    final taskId = _pendingImageTask;
    if (taskId == null) return;
    await widget.api.post(
      '/conversations/${widget.conversation['id']}/images',
      {'taskId': taskId},
    );
    if (!mounted) return;
    if (!await _load()) throw StateError(_error ?? '图片已保存，无法刷新聊天。');
    if (mounted) setState(() => _pendingImageTask = null);
  }

  Future<void> _retryImage() async {
    if (_mediaBusy) return;
    setState(() => _mediaBusy = true);
    try {
      await _publishImage();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _mediaBusy = false);
    }
  }

  Future<void> _speak(Map<String, dynamic> message) async {
    if (_mediaBusy) return;
    setState(() => _mediaBusy = true);
    try {
      final accepted = await widget.api.post(
        '/media-tasks/tts',
        {
          'text': message['content']?.toString() ?? '',
          if (message['characterId'] != null)
            'characterId': message['characterId'].toString(),
        },
        headers: {'Idempotency-Key': const Uuid().v4()},
      );
      final task = await _waitForMediaTask(accepted);
      final mediaUrl = task['mediaUrl']?.toString();
      if (mediaUrl == null || !mediaUrl.startsWith('/api/v1/media/')) {
        throw StateError('语音任务没有返回有效的媒体地址。');
      }
      final media = await widget.api.getBytes(
        mediaUrl.replaceFirst('/api/v1', ''),
      );
      if (!mounted) return;
      await _audioPlayer.play(
        BytesSource(media.bodyBytes, mimeType: media.headers['content-type']),
      );
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) setState(() => _mediaBusy = false);
    }
  }

  Future<void> _sendGroup(String text) async {
    final job = await widget.api.post(
      '/conversations/${Uri.encodeComponent(widget.conversation['id'].toString())}/jobs',
      {
        'content': text,
        'mode': _groupMode,
        if (_groupMode == 'manual' && _speakerId != null)
          'speakerIds': [_speakerId],
      },
      headers: {'Idempotency-Key': const Uuid().v4()},
    );
    final jobId = job['jobId']?.toString();
    if (jobId == null || jobId.isEmpty) {
      throw const FormatException('服务器没有返回群聊任务编号。');
    }
    var cursor = 0;
    var status = job['status']?.toString() ?? 'queued';
    for (var attempt = 0; attempt < 600; attempt++) {
      if (!mounted) return;
      final events = await widget.api.get(
        '/jobs/${Uri.encodeComponent(jobId)}/events?after=$cursor',
      );
      final items = _items(events['items']);
      for (final event in items) {
        final type = event['type']?.toString();
        final characterId = event['characterId']?.toString();
        if (type == 'member.running' && characterId != null) {
          setState(() {
            _speakerId = characterId;
            _streaming = '';
          });
        } else if (type == 'delta' && characterId != null) {
          setState(() {
            if (_speakerId != characterId) {
              _speakerId = characterId;
              _streaming = '';
            }
            _streaming += event['text']?.toString() ?? '';
          });
        } else if (type == 'member.failed' || type == 'member.uncertain') {
          setState(() => _error = event['error']?.toString() ?? '群聊角色生成失败。');
        }
      }
      cursor = (events['nextCursor'] as num?)?.toInt() ?? cursor;
      status = events['status']?.toString() ?? status;
      if (const {
        'succeeded',
        'failed',
        'cancelled',
        'uncertain',
      }.contains(status)) {
        final loaded = await _load();
        if (!loaded) throw StateError(_error ?? '无法确认群聊结果是否已保存。');
        if (status != 'succeeded') {
          throw StateError('群聊任务状态：$status');
        }
        return;
      }
      await Future<void>.delayed(const Duration(milliseconds: 300));
    }
    throw StateError('群聊任务仍在后台运行，请稍后刷新对话。');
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
    if (widget.conversation['type'] == 'group') {
      try {
        await _sendGroup(text);
      } catch (error) {
        if (!mounted) return;
        final reloaded = await _load();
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
          if (_streaming.isNotEmpty) {
            _messages = [
              ..._messages,
              {'role': 'assistant', 'content': _streaming, 'incomplete': true},
            ];
          }
        });
      } finally {
        if (mounted) {
          setState(() {
            _sending = false;
            _streaming = '';
          });
        }
      }
      return;
    }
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
        if (widget.conversation['type'] == 'group' && _members.isNotEmpty) ...[
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: DropdownButtonFormField<String>(
              key: const ValueKey('group-mode'),
              initialValue: _groupMode,
              decoration: const InputDecoration(
                labelText: '回复方式',
                border: OutlineInputBorder(),
              ),
              items: const [
                DropdownMenuItem(value: 'manual', child: Text('指定角色')),
                DropdownMenuItem(value: 'natural', child: Text('自动接龙（自然选择）')),
              ],
              onChanged: _sending
                  ? null
                  : (value) {
                      if (value != null) setState(() => _groupMode = value);
                    },
            ),
          ),
          if (_groupMode == 'manual')
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
              child: DropdownButtonFormField<String>(
                key: const ValueKey('group-speaker'),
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
                onChanged: _sending
                    ? null
                    : (value) => setState(() => _speakerId = value),
              ),
            ),
        ],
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
                          if (assistant)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: CharacterAvatar(
                                api: widget.api,
                                radius: 18,
                                url: _members.firstWhere(
                                  (m) =>
                                      m['id'] ==
                                      (streaming
                                          ? _speakerId
                                          : message['characterId']),
                                  orElse: () => {},
                                )['avatarUrl'],
                              ),
                            ),
                          if (message['mediaUrl'] != null)
                            SizedBox(
                              width: 320,
                              height: 260,
                              child: CharacterImage(
                                api: widget.api,
                                url: message['mediaUrl'],
                                fit: BoxFit.contain,
                              ),
                            ),
                          if (assistant &&
                              !streaming &&
                              (message['content']?.toString().isNotEmpty ??
                                  false))
                            IconButton(
                              tooltip: '朗读',
                              onPressed: _mediaBusy
                                  ? null
                                  : () => _speak(message),
                              icon: const Icon(Icons.volume_up_outlined),
                            ),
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
        if (_pendingImageTask != null)
          TextButton.icon(
            onPressed: _mediaBusy ? null : _retryImage,
            icon: const Icon(Icons.refresh),
            label: const Text('重试发送图片'),
          ),
        if (_sending) const LinearProgressIndicator(minHeight: 2),
        SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(10, 8, 10, 10),
            child: Row(
              children: [
                IconButton(
                  tooltip: '生成图片',
                  onPressed: _mediaBusy || _sending || _pendingImageTask != null
                      ? null
                      : _createImage,
                  icon: const Icon(Icons.image_outlined),
                ),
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
