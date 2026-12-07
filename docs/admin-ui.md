# 浏览器管理工作台

入口：同一服务的 `/admin/`。生产需要后端配置 Cloudflare Access、指定管理员域名与 HTTPS。前端不提供任何绕过 Access 的模式。所有静态资源本地托管，原生 ES modules，无框架、无外部字体或 CDN。

## 信息架构与完整配置清单

已对照 `server/src/{app,llmProfile,modelPrompts,media,memories,jobs}.mjs`、Flutter 的 `configuration_editors.dart` 和 `client_app.dart` 检查。逐项手机控件 → 浏览器页面 → 实际写入接口及排除依据见 [完整迁移清单](admin-phone-settings-inventory.md)。

| 来源 / 配置 | 浏览器覆盖 | 说明 |
|---|---|---|
| 首次初始化 | 初始化口令、用户名、密码 | 用户名 3–80 位指定字符；密码 14–256 位；不将两位 Access 用户自动映射为所有者 |
| 登录与身份 | 所有者登录、退出、过期后重新登录、Access 邮箱与所有者用户名分别展示 | HttpOnly cookie + CSRF，浏览器不持有应用 bearer |
| LLM API | 新建、编辑、删除；名称、HTTPS Base URL、默认模型、API key、自定义请求头 | 密钥留空省略；请求头留空省略，JSON 对象显式全量替换，`{}` 清空；服务端不返回旧值 |
| 模型列表 | 手动输入模型 ID；点击按钮才查询服务商 | 不自动发现；失败可重试；不发送测试聊天 |
| 模型优先提示词 | 按 API profile ID + 实际 model ID 的启用开关与提示词 | 独立完整页面；先读成功才能编辑；40,000 字符上限；不提供自动填入/启用示例 |
| 角色身份 | 名称、上传头像、头像路径、简介 | 可以先创建再关联模型；PNG/JPEG/WebP 最大 5 MB |
| 角色人设 | systemPrompt、userRelationship、relationships、speakingPreferences | relationships 是角色 ID/名称到关系描述的 JSON 对象 |
| 角色背景 | location、timezone、appearance | appearance 是外貌/图片创作参考，不宣称是后端未实现的独立持久化图片提示词 |
| 角色模型 | llmProfileId、modelOverride、contextLimit、generation | generation 支持 temperature/top_p/max_tokens/frequency_penalty/presence_penalty，前端匹配服务端范围与整数校验 |
| 角色记忆 | memoryEnabled；记忆新建、编辑、删除、范围、会话、内容、置顶、来源消息 ID | group 必须绑定会话，shared 不得绑定；失败保留草稿 |
| 角色声音 | model、voice、language、format、description；创建时与角色原子保存，已有角色独立完整页面编辑 | 支持 MiMo 预设和 voicedesign；设计模式省略并隐藏预设 voice，要求 description；不自动试听；不跟随全局默认 |
| 群组 | 列表、创建、标题、成员选择、现有成员与模型链接 | 创建仅允许已关联模型角色；不显示或发送会话消息 |
| 全局媒体 | Latent Base URL/API key；MiMo 仅共享 Base URL/API key | 媒体密钥独立于 LLM 配置；编辑留空保留；五项声音配置属于各角色 |
| 相册 | 每个角色的私人相册、图片查看、cursor 分页 | 对 assetId 去重，只请求受保护同源图片，无生成操作 |
| 用量 | API/成功请求、输入/输出/总 token、图片请求、对话轮次、每日记录；角色及 from/to 过滤 | 未报告 token 显示 —，无虚构统计 |
| 所有者凭据维护 | 展示当前身份与接口限制 | 现有 API 无用户名/密码修改、添加其他所有者接口，不伪装成可保存表单 |
| 手机服务器地址 | 浏览器固定同源 BFF，不暴露可编辑服务器地址 | 防止将凭据发往任意服务器；手机端的地址设置仍属于设备连接配置 |
| 手机关于/更新 | 不迁移 APK 安装与 GitHub 更新按钮 | 移动客户端版本、安装包更新是设备功能，不是后端配置 |

### 经实际手机源码核实的非迁移项与已修复项

- 群名修改、成员增减、群组删除：实际手机未提供这些控件，不是漏迁移的手机功能。已覆盖手机的选择成员并创建群组。
- 用户名/密码修改或新建第二位 app owner：没有 API；两个 Access 邮箱只是准入名单，仍明确登录现有 app owner。
- 已有角色解除模型关联已实现：角色页选择「暂不关联」并保存，发送 `llmProfileId:null`；省略该字段仍保留旧值。后端与浏览器测试覆盖读取、重新关联和磁盘持久化。
- 相册删除/导入：API 只读。
- 持久化独立图片提示词：没有 API；仅编辑角色外貌。`media-tasks/images` 的 prompt/resolution/steps/sampler/scheduler 属于每次付费生成任务，不在配置工作台执行。
- 手机群聊实际只有 manual/natural 回复方式与「本轮发言角色」，是 `_ChatPage` 内存态、本轮 job 参数，不是独立非聊天配置；不新增持久化默认设置。图片描述是空白编辑器直接触发付费生成，不是保存的独立图片提示词。
- 前端不修改手机 UI、服务器已有语义、生产部署或发布版本。

## 交互与安全

侧栏 + 主从式完整页面；390px 下切换为可横向滚动的模块导航与单列编辑器。暖灰底、克制梅紫品牌色，编号分区与常驻保存栏。语义表单标签、明确焦点、44px 操作按钮、`role=alert/status`，尊重减少动画偏好。删除使用页面内确认，不使用 alert/prompt/confirm。

读取失败只显示错误和重试，不生成可保存的空白默认值。保存失败原表单和内存草稿保留；SPA 路由往返及会话过期重新登录可以恢复草稿。取消不发送写请求。刷新/关闭页面会丢失内存草稿；退出清除草稿。密钥草稿也只在内存中，不使用 localStorage/sessionStorage/IndexedDB，不渲染任何未信任 HTML。已保存密钥从不读回，空值省略保护已有密钥与自定义请求头。

生产 Access、cookie、安全头、JWT 验证和反向代理的细节见 `admin-security.md`。接口约定见 `admin-api-contract.md`。

## 验证与复现

在项目根目录：

```sh
npm ci --prefix server
npm ci --prefix server/admin-test
npm exec --prefix server/admin-test -- playwright install chromium
npm --prefix server/admin-test test
```

测试依赖仅在 `admin-test/package.json`，不增加生产依赖。浏览器集成测试使用真实 Chromium + 真实 Fastify BFF + SQLite；通过 Playwright request routing 将 HTTPS 请求送入 `app.inject`，Access JWT 使用隔离测试 RSA 签名/JWKS。没有生产网络或实际服务商调用。明确故障注入覆盖读失败/保存失败；一次**显式点击**模型发现使用拒绝调用的 provider stub；除此之外不自动查询服务商，更无付费请求。

浏览器场景覆盖初始化、登录/退出、头像上传与保存读取、cookie 丢失过期重登恢复草稿、无模型创建角色、profile 创建/编辑及 omitted secrets/headers payload、profile/model 提示词 payload、角色模型关联、voice-design payload 不含 voice、共享置顶记忆、群组创建、媒体密钥、取消不写、删除被引用 profile 被拒绝后可重试、模型发现失败可重试、相册空态、统计和读失败无空白保存表单。单元测试补充必要密钥、生成参数范围/整数校验。

截图：`server/admin-test/artifacts/desktop.png` (1440px) 与 `mobile.png` (390px)，由同一真实浏览器集成场景生成并视觉检查。尚未实测：生产 Cloudflare/真实登录身份、付费服务商、已有非空相册分页、多浏览器兼容性、屏幕阅读器。这些不应被测试输出误认为已验证。
