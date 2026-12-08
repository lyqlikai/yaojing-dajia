# Flutter 设置：单页工作区

## 范围与结构

实际入口是 `lib/features/yaojing_dajia/client_app.dart` 的 `_MainShell` → `_SettingsPage`，不是上游 Kelivo 设置模块。设置现在使用 `SettingsWorkspace`，在同一个 Scaffold / 滚动区中切换「模型」「媒体服务配置」「账户与关于」。没有设置子路由或表单弹窗。

以下层级以进入对应顶级页面为深度 0，计新增配置路由，不计同页点击、下拉选择器和破坏性删除确认：

| 配置 | 原深度 | 新深度 / 入口 |
|---|---:|---|
| LLM 新增 / 名称 / URL / 密钥 / 默认模型 | 1 | 0，模型区选择配置或新增 |
| LLM 自定义请求头 | 未提供 Flutter 编辑入口 | 0，API 表单 JSON 字段 |
| 获取模型 / 手动模型 ID | 1 | 0，同一 API 表单下方 |
| 选模型 → 设为默认模型 | 2 | 0，模型详情原地展开 |
| API × 模型优先提示词开关 / 内容 / 保存 | 2 | 0，模型详情原地展开 |
| 全局 Latent URL / Key | 2 | 0，媒体区完整表单 |
| 全局 MiMo URL / Key | 2 | 0，媒体区完整表单 |
| 服务器状态 / 退出账户 | 0 | 0，账户区 |
| 关于 / 版本 / 更新 | 1 | 0，账户区内联；更新检查改为明确点击触发 |
| 新建数字人：信息 / 人设 / 模型 / 五项声音参数 | 1（从数字人列表进入） | 1，原完整创建页保持，无关联字段子页 |
| 数字人详情：人设 / 模型覆盖 / 上下文 token 上限 | 1（从详情继续进入） | 0，详情内联展开 |
| 数字人详情：关联 LLM API | 1 | 0，详情内联选择与保存 |
| 数字人详情：模型 / 预设音色 / 语言 / 格式 / 声音描述 | 1 | 0，详情内联展开 |
| 数字人详情：记忆开关 / 新增 / 编辑 / 范围 / 对话绑定 | 0 / 1 | 0，详情内联编辑 |
| 相册、聊天、新建会话 / 图片生成 | 非设置任务 | 保持任务自己的入口，不属于设置导航堆栈 |
| 删除记忆 | 确认弹窗 | 保留破坏性删除确认，不作为配置子层级 |

## 草稿和安全语义

- 仅创建已访问 API 的编辑器，以带稳定 key 的隐藏 pane 保留草稿；不预先展开所有配置的大表单。
- 选择其他配置、模型或分区不提交草稿；同一 API 与模型恢复自己的开关和内容。保存失败保留草稿并原地提示。
- API 表单与模型提示词分别保存 / 撤销。新增 API 首次保存后继续在原编辑器配置模型；再次新增打开新的空表单，已保存配置仍映射回原有编辑器。
- 空白 API Key 不提交字段，保留服务器密钥。自定义请求头**不会由现有服务端 API 回传**，空白同样不提交；输入 `{}` 才清空。避免编辑其他字段时意外清空已有请求头。密钥输入遮挡、无建议和自动纠正；失败反馈不回显服务器原始错误或凭据。
- 获取模型仅在明确点击时请求 `/models`。打开模型编辑器只读取 `/model-prompts`；不会调用聊天、图像生成或 TTS 付费端点。
- 数字人的声音设计模型仍省略 `voice`，预设模型仍保留预设音色；五项参数独立保存，服务 URL / Key 仍属于全局媒体配置。
- 所有新异步读写均检查 mounted；设置工作区从不 pop。详情页返回先收起内联编辑区、保留草稿；迟到的保存不弹出底层路由，也不关闭另一个当前编辑区。
- 草稿只在当前会话的 widget 生命周期保留，不写入本地持久化存储；离开并销毁工作区或退出账户后不保留未保存凭据。

## 设计依据

已阅读本地 Apple Design 上游 SKILL 及 10 个相关参考：
`settings.md › Task-specific options`、`entering-data.md › Best practices`、`accessibility.md › Vision`、`layout.md`、`typography.md`、`color.md`、`designing-for-ios.md › Best practices`、`cross-platform.md › Conventions to check`、`text-fields.md › Best practices`、`dark-mode.md › Best practices`。

实现沿用应用的 ThemeData / ColorScheme、Material 控件与平台惯例；配置卡间距 16–20 dp、布局最大宽度 860 dp，操作行使用 Wrap；支持系统浅深色、2 倍字号、键盘缩小视口和滚动关闭键盘。截图来自实际 Flutter widget 渲染，不是 HTML 复刻。

## 验证

Flutter SDK：`/home/ubuntu/.hermes/cache/scratch/flutter-sdk/bin`。

```
flutter test test/features/yaojing_dajia --reporter expanded
flutter analyze lib/features/yaojing_dajia test/features/yaojing_dajia
dart format --output=none --set-exit-if-changed lib/features/yaojing_dajia test/features/yaojing_dajia
```

原有 127 个用例保留并按新导航更新交互断言；新增工作区完整流程、错误/取消/隔离/迟到读取、内联容器以及 4 个 390×844 浅深色 × 1/2 倍字号渲染用例。共 135 个用例通过，静态分析无问题。

真实中文字体渲染命令：

```
APP_VISUAL_FONT=/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc \
APP_VISUAL_CAPTURE_DIR=/home/ubuntu/.hermes/cache/scratch/settings-flat-app \
flutter test test/features/yaojing_dajia/app_design_test.dart \
  --plain-name 'settings workspace renders' --update-goldens --reporter expanded
```

输出 `settings-{overview,connection,prompt,keyboard,media}-{light,dark}-{1,2}x.png`。已通过视觉工具检查浅色连接表单、深色 2 倍字号提示词、浅色 2 倍媒体以及键盘缩小视口保存操作。没有横向溢出；大型字号可滚动到完整操作区。长 URL 单行横向编辑是原生 TextField 行为。键盘用 viewInsets 模拟，截图不含操作系统键盘本体。小字号辅助文案的视觉对比沿用既有主题，已从实际 token 计算：浅色正文 / 卡片 `#261F23 / #F5F1F3` 为 14.40:1，次要文案 `#60565D / #F5F1F3` 为 6.28:1，主色 / 页面为 7.29:1；深色对应正文 14.79:1、次要文案 9.90:1、主色 / 页面 10.62:1。未进行设备级屏幕阅读器或真机键盘验收。

现有仓库确定性 goldens 未修改；真实字体检查图输出到 scratch。未提交、推送、部署、构建 APK 或发起真实模型调用。
