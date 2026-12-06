import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

import 'server_api.dart';

// Only server-owned opaque asset paths may carry the session header. Never use
// Image.network with authenticated headers on an arbitrary character URL.
String? privateImagePath(Object? value) {
  final path = value?.toString() ?? '';
  return RegExp(
        r'^/api/v1/(media|character-avatars)/[a-f0-9-]{36}$',
      ).hasMatch(path)
      ? path.substring('/api/v1'.length)
      : null;
}

class CharacterImage extends StatefulWidget {
  const CharacterImage({
    super.key,
    required this.api,
    required this.url,
    this.fit = BoxFit.cover,
    this.avatar = false,
  });
  final YaojingServerApi api;
  final Object? url;
  final BoxFit fit;
  final bool avatar;
  @override
  State<CharacterImage> createState() => _CharacterImageState();
}

class _CharacterImageState extends State<CharacterImage> {
  Future<Uint8List>? _bytes;
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(CharacterImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.url != widget.url || oldWidget.api != widget.api) _load();
  }

  void _load() {
    final path = privateImagePath(widget.url);
    _bytes = path == null
        ? null
        : widget.api.getBytes(path).then((r) => r.bodyBytes);
  }

  Widget _failure() => widget.avatar
      ? const Icon(Icons.face_outlined)
      : Center(
          child: TextButton.icon(
            onPressed: () => setState(_load),
            icon: const Icon(Icons.refresh),
            label: const Text('图片加载失败，重试'),
          ),
        );
  @override
  Widget build(BuildContext context) => _bytes == null
      ? _failure()
      : FutureBuilder<Uint8List>(
          future: _bytes,
          builder: (context, snapshot) {
            if (snapshot.hasError) return _failure();
            if (!snapshot.hasData) {
              return const Center(
                child: SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              );
            }
            return Image.memory(
              snapshot.data!,
              fit: widget.fit,
              width: double.infinity,
              height: double.infinity,
              cacheWidth: widget.avatar ? 192 : 1200,
              errorBuilder: (_, __, ___) => _failure(),
            );
          },
        );
}

class CharacterAlbumPage extends StatefulWidget {
  const CharacterAlbumPage({
    super.key,
    required this.api,
    required this.character,
  });
  final YaojingServerApi api;
  final Map<String, dynamic> character;
  @override
  State<CharacterAlbumPage> createState() => _CharacterAlbumPageState();
}

class _CharacterAlbumPageState extends State<CharacterAlbumPage> {
  final List<Map<String, dynamic>> _photos = [];
  String? _cursor;
  String? _error;
  bool _loading = false;
  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool more = false}) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await widget.api.get(
        '/characters/${Uri.encodeComponent(widget.character['id'].toString())}/album?limit=30${more && _cursor != null ? '&cursor=${Uri.encodeQueryComponent(_cursor!)}' : ''}',
      );
      if (!mounted) return;
      setState(() {
        if (!more) _photos.clear();
        final seen = _photos.map((p) => p['assetId']).toSet();
        for (final photo in (result['items'] as List? ?? []).whereType<Map>()) {
          if (seen.add(photo['assetId'])) {
            _photos.add(Map<String, dynamic>.from(photo));
          }
        }
        _cursor = result['nextCursor']?.toString();
      });
    } catch (error) {
      if (mounted) setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text('${widget.character['name']} · 相册'),
      actions: [
        IconButton(
          tooltip: '刷新相册',
          onPressed: _loading ? null : _load,
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: Column(
      children: [
        if (_error != null)
          MaterialBanner(
            content: Text(_error!),
            actions: [
              TextButton(
                onPressed: () =>
                    _load(more: _photos.isNotEmpty && _cursor != null),
                child: const Text('重试'),
              ),
            ],
          ),
        if (_loading)
          const Padding(
            padding: EdgeInsets.all(16),
            child: CircularProgressIndicator(),
          ),
        Expanded(
          child: _photos.isEmpty
              ? Center(
                  child: Text(
                    _loading
                        ? '正在加载照片…'
                        : _error == null
                        ? '还没有照片'
                        : '无法加载相册',
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: GridView.builder(
                    padding: const EdgeInsets.all(16),
                    physics: const AlwaysScrollableScrollPhysics(),
                    gridDelegate:
                        const SliverGridDelegateWithMaxCrossAxisExtent(
                          maxCrossAxisExtent: 220,
                          crossAxisSpacing: 12,
                          mainAxisSpacing: 12,
                        ),
                    itemCount: _photos.length,
                    itemBuilder: (context, index) {
                      final photo = _photos[index];
                      return Card(
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          key: ValueKey('album-${photo['assetId']}'),
                          onTap: () => Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => Scaffold(
                                appBar: AppBar(
                                  title: Text(
                                    '${widget.character['name']} · 照片',
                                  ),
                                ),
                                body: InteractiveViewer(
                                  minScale: 0.5,
                                  maxScale: 5,
                                  child: SizedBox.expand(
                                    child: CharacterImage(
                                      api: widget.api,
                                      url: photo['mediaUrl'],
                                      fit: BoxFit.contain,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          child: CharacterImage(
                            api: widget.api,
                            url: photo['mediaUrl'],
                          ),
                        ),
                      );
                    },
                  ),
                ),
        ),
        if (_cursor != null)
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: FilledButton.tonal(
                onPressed: _loading ? null : () => _load(more: true),
                child: const Text('加载更多'),
              ),
            ),
          ),
      ],
    ),
  );
}

class CharacterAvatar extends StatelessWidget {
  const CharacterAvatar({
    super.key,
    required this.api,
    required this.url,
    this.radius = 25,
  });
  final YaojingServerApi api;
  final Object? url;
  final double radius;
  @override
  Widget build(BuildContext context) => CircleAvatar(
    radius: radius,
    backgroundColor: Theme.of(context).colorScheme.primaryContainer,
    child: ClipOval(
      child: SizedBox.square(
        dimension: radius * 2,
        child: CharacterImage(api: api, url: url, avatar: true),
      ),
    ),
  );
}

class CharacterAvatarEditor extends StatefulWidget {
  const CharacterAvatarEditor({
    super.key,
    required this.api,
    required this.url,
    required this.onChanged,
    this.compact = false,
    this.onBusyChanged,
  });
  final YaojingServerApi api;
  final Object? url;
  final Future<void> Function(String) onChanged;
  final bool compact;
  final ValueChanged<bool>? onBusyChanged;
  @override
  State<CharacterAvatarEditor> createState() => _CharacterAvatarEditorState();
}

class _CharacterAvatarEditorState extends State<CharacterAvatarEditor> {
  bool _busy = false;
  Future<void> _pick() async {
    if (_busy) return;
    setState(() => _busy = true);
    widget.onBusyChanged?.call(true);
    try {
      final file = await ImagePicker().pickImage(
        source: ImageSource.gallery,
        maxWidth: 1024,
        maxHeight: 1024,
        imageQuality: 88,
      );
      if (file == null || !mounted) return;
      if (await file.length() > 5 * 1024 * 1024) {
        throw const FormatException('头像不能超过 5 MB。');
      }
      final bytes = await file.readAsBytes();
      final result = await widget.api.post('/character-avatars', {
        'data': base64Encode(bytes),
      });
      final url = result['avatarUrl']?.toString();
      if (url == null || privateImagePath(url) == null) {
        throw const FormatException('服务器返回了无效的头像。');
      }
      if (!mounted) return;
      await widget.onChanged(url);
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.toString())));
      }
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        widget.onBusyChanged?.call(false);
      }
    }
  }

  @override
  Widget build(BuildContext context) => Row(
    children: [
      CharacterAvatar(
        api: widget.api,
        url: widget.url,
        radius: widget.compact ? 20 : 25,
      ),
      if (!widget.compact) ...[
        const SizedBox(width: 12),
        Expanded(
          child: Text(
            _busy ? '正在上传头像…' : '头像',
            style: Theme.of(context).textTheme.titleSmall,
          ),
        ),
      ],
      IconButton(
        tooltip: '修改头像',
        onPressed: _busy ? null : _pick,
        icon: _busy
            ? const SizedBox.square(
                dimension: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(Icons.add_photo_alternate_outlined),
      ),
    ],
  );
}
