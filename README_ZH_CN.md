<div align="center">
  <img src="assets/yaojing_icon.png" alt="妖精打架" width="112" />

# 妖精打架

**私有部署、服务器驱动的 AI 数字人聊天应用。**

Android 客户端 + 自托管 API。供应商密钥和聊天数据由服务器管理；客户端只连接妖精打架后端。

</div>

## 项目状态

项目仍在积极开发中。当前代码包含移动端流程，以及经自动化测试的 Node.js API：单用户初始化、集中管理并加密保存 LLM 配置、数字人、私聊/群聊会话、持久化流式聊天任务、超限摘要、按数字人隔离的记忆、媒体任务与用量统计。签名 Android 发布版仍需通过托管构建与模拟器验收门禁。

客户端以 [Kelivo](https://github.com/Chevey339/kelivo) 为改造基底，遵循 AGPL-3.0。修改或分发时请保留 [`LICENSE`](LICENSE) 与第三方声明。

## 架构

- `lib/features/yaojing_dajia/`：手机端客户端和后端连接。
- `server/`：Node.js 22 / Fastify API、SQLite、加密保存的供应商密钥、测试和容器配置。
- `android/`：Android 应用及原生集成配置。

## 后端开发

```sh
cd server
npm ci
npm test
npm run check
```

部署说明和安全要求见 [`server/README.md`](server/README.md)。不要提交 `.env`、供应商 API Key、初始化令牌、签名密钥或生产数据。应用加密主密钥必须与数据库分开备份。

## Android 开发

需要 Flutter 3.47.6、Java 17、Android SDK，以及下载 Flutter/Gradle 依赖的网络连接。

```sh
flutter pub get --enforce-lockfile
dart run flutter_launcher_icons -f flutter_launcher_icons.yaml
flutter test
flutter build apk --debug
```

仓库 CI 会运行后端测试和 Android 客户端验证。CI 中的 debug APK 仅为短期预览产物，不是正式签名版本。只有完整构建并验证后才会发布 GitHub Release。

## 许可证

AGPL-3.0。仓库保留 Kelivo 上游许可和第三方声明。
