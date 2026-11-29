# Safari AI 浏览助手

这是一个面向 macOS Safari 的 Manifest V3 Web Extension 原型。点击工具栏按钮后，扩展在当前网页右侧注入独立 iframe 面板。开发版本使用可重复的模拟模型，验证普通聊天、网页总结、选区翻译、上下文隔离、流式输出、取消、失败重试和复制回答。

当前源码位于独立仓库 `fengchupc/safari-ai-assistant`。

## 当前实现

- Safari 按已授权的网站加载轻量内容脚本，以可靠接收工具栏点击。用户仍可在 Safari 中按网站控制访问权限，正文只在总结、翻译或网页追问时读取。`activeTab` 动态注入保留为回退路径。
- 面板显示页面标题和 URL，支持关闭、新建对话、键盘发送和三种上下文模式。
- 面板提供可运行的原生 ChatGPT OAuth 登录入口：Authorization Code + PKCE 在 macOS 系统认证窗口中完成，令牌只存入 Keychain；未配置客户端时会显示缺失状态。
- 侧栏打开时压缩网页布局宽度，关闭后恢复原有内联布局，避免覆盖主要网页内容。
- 普通聊天不构造或发送标题、URL、正文。切换上下文会新建独立对话。
- 总结操作才读取正文。提取器优先 `article`、`main`、`[role=main]`，排除导航、页脚、表单、脚本和常见辅助区域。
- 选区在内容脚本加载后持续跟踪。翻译请求只包含选中文字，不包含页面标题或 URL。
- 模拟提供方实现统一的 `generate(request, { signal, onDelta })` 语义，支持逐片段输出、AbortSignal 取消和固定错误触发。
- 请求用 `requestId`、`conversationId` 和页面 `sourceId` 隔离。取消后或导航后的迟到片段会被丢弃。
- 浏览器内部页面、无权限页面或空正文会显示明确错误。无法注入时工具栏显示红色 `!` 标记并更新提示文字。

## 本地测试

依赖 Node.js 24 或兼容版本。

```bash
cd safari-ai-assistant
npm install
npm run check
```

打开网页样例：

```bash
npm run serve:fixtures
```

然后访问 `http://localhost:4173/technical-document.html` 或 `http://localhost:4173/long-post.html`。样例包含导航、正文、页脚、版本号、数字、代码、长帖和已加载评论。

## Safari 临时加载

本仓库所在的 Linux 环境没有 Safari、Xcode 或 Apple 签名工具，以下步骤依据 Apple Safari Web Extension 的开发流程编写，尚未在本机执行：

1. 在 Apple Silicon Mac 上安装当前稳定版 Xcode，并启用 Safari 的开发者功能。
2. 使用 Xcode 的 Safari Web Extension Converter，将 `extension/` 转成 macOS 容器项目：

   ```bash
   xcrun safari-web-extension-converter extension \
     --project-location ./macos \
     --app-name "Safari AI Assistant" \
     --bundle-identifier com.fengchupc.Safari-AI-Assistant
   ```

3. 在 Xcode 中选择本地开发团队和唯一 Bundle Identifier，构建并运行容器 App。
4. 在 Safari 的扩展设置中启用扩展。打开测试页面，授予当前网站权限后点击工具栏按钮。
5. 在 Safari 的扩展设置中允许测试网站。声明式内容脚本负责接收工具栏消息，`scripting.executeScript` 仅作为回退。

长期安装还需要 Apple Developer Program、Developer ID／App Store 签名、公证和发行配置。临时加载不能证明退出 Safari 或重启 macOS 后仍长期可用。

## GitHub Actions macOS 构建

仓库包含 `Build macOS Safari App` 工作流。推送影响扩展或构建脚本的 `main` 提交时会自动运行，也可以在 GitHub 的 Actions 页面手动执行。

工作流会：

1. 在 `macos-latest` runner 安装 Node.js 24 并运行全部自动测试。
2. 使用 Safari Web Extension Converter 创建临时 Xcode 容器项目。
3. 用当前 Xcode 为 Apple Silicon `arm64` 编译 Release App。
4. 对宿主 App 和 Safari Extension 使用同一 ad-hoc identity 签名并验证内嵌扩展。
5. 上传 `safari-ai-assistant-macos-arm64-adhoc-signed` artifact，内含 `Safari-AI-Assistant-macOS-arm64-adhoc-signed.zip`。
6. 在 `main` 构建成功后按 `package.json` 版本创建 GitHub Release（例如 `v0.2.0`）并上传同一个 ZIP；同版本重跑会覆盖 Release asset。

### 配置 Sign in with ChatGPT 构建

先在 OpenAI 获得应用资格并登记回调地址。然后打开 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables**，设置以下 Repository variables（这些不是用户令牌，也不应填写 client secret）：

| 变量 | 内容 |
| --- | --- |
| `OPENAI_SIWC_CLIENT_ID` | OpenAI 分配的公开 OAuth Client ID |
| `OPENAI_SIWC_AUTHORIZE_URL` | 官方授权端点完整 URL |
| `OPENAI_SIWC_TOKEN_URL` | 官方令牌端点完整 URL |
| `OPENAI_SIWC_REDIRECT_URI` | 在 OpenAI 登记的完整回调 URI |
| `OPENAI_SIWC_CALLBACK_SCHEME` | 回调 URI 的 scheme，例如 `com.example.app` |
| `OPENAI_SIWC_SCOPES` | OpenAI 为该应用批准的 scopes，以空格分隔 |

保存后在 Actions 手动运行一次 **Build macOS Safari App**。构建脚本把这些公开配置写入扩展 `Info.plist`，并注册回调 scheme；不会把 client secret 或用户令牌写进产物。若 OpenAI 为该客户端要求 confidential-client secret，不能将其放入扩展，必须增加受控后端完成换码。

登录链路由 `native/SafariWebExtensionHandler.swift` 实现。面板通过 Safari native messaging 请求登录、查询状态和退出；访问令牌、刷新令牌与 ID token 只由原生扩展进程访问并存入 macOS Keychain。当前实现不会把这些令牌交给网页 DOM、JavaScript storage 或日志。

下载地址：优先打开 [GitHub Releases](https://github.com/fengchupc/safari-ai-assistant/releases/latest) 下载 ZIP。也可以打开 [Build macOS Safari App](https://github.com/fengchupc/safari-ai-assistant/actions/workflows/build-macos.yml)，选择成功的运行，在页面底部下载短期保留的 artifact。

CI 产物使用临时 ad-hoc identity 签名，以满足 Xcode 对宿主 App 和内嵌 `.appex` 的一致性校验。该签名没有开发者身份，适合验证转换和编译。Safari 实机启用、长期安装和对外分发仍需要 Apple Developer 签名、公证及对应 entitlements。仓库没有保存证书、私钥或签名密码。

## 模拟模式验收

- A1：选择“无网页上下文”连续发送消息。自动测试确认请求不含标题、URL 或正文。
- A2：打开 `technical-document.html`，点击“总结当前页”。提取测试确认保留 `Orion SDK 4.2`、`macOS 26` 和命令，排除导航与页脚。
- A3：选择含 `npm test` 的段落后点击翻译。无选区时会提示先选择文字。自动测试确认请求只含选区文字。
- A4：生成时导航到另一测试页。新文档生成新的 `sourceId`，旧片段不会写入新页面会话。
- A5：正常消息显示流式片段。点击停止验证取消。在消息中加入 `[模拟失败一次]` 触发一次固定错误，再点“重试”验证新请求成功。

## 平台接入状态

| 项目 | 当前状态 | 继续验收需要 |
| --- | --- | --- |
| Sign in with ChatGPT 与真实模型 | 原生 OAuth + PKCE、Keychain、登录/退出/状态 UI 已实现；未配置的构建会明确提示。模型仍为模拟提供方 | OpenAI 应用资格与上述客户端变量；真实模型还需要独立的套餐调用授权和 Business 工作区许可 |
| 官方 ChatGPT 历史与原线程续聊 | 未实现。公开登录和套餐调用权限不能证明可访问既有会话 | OpenAI 明确提供官方对话列表、消息读取和原线程写入接口后单独验证 |
| ChatGPT 调用 Safari | 未实现 | OpenAI 官方支持 Safari 或提供受支持的自建扩展注册方式后，分别验证网页版与桌面端 |
| 长期安装 | CI 构建已配置，实机未验证 | macOS 26+ 实机、签名资产和公证条件 |

当前云环境的出口策略拒绝 `developers.openai.com` 和 OpenAI 帮助中心，返回代理层 403。因此本次无法在线复核参考文档在 2026-11-30 的最新端点与 scope；这些值必须来自获批应用的官方配置，源码不会猜测或硬编码未核验地址。

### 1. OpenAI 登录与真实聊天

状态：登录代码已实现，待平台配置和 macOS 实机验证。当前有登录按钮、原生 OAuth Authorization Code + PKCE、Keychain 存储、状态查询和退出；模型生成仍使用 `mockProvider`，没有把身份登录误写成模型调用授权。

证据：`native/SafariWebExtensionHandler.swift` 处理 `AUTH_STATUS`、`AUTH_LOGIN`、`AUTH_LOGOUT`，校验 OAuth state，使用 S256 PKCE 换码，并通过 Security framework 保存令牌。扩展后台只转发状态对象；源码中没有 API Key、client secret、ChatGPT Cookie 读取或私有接口地址。面板即使登录成功也显示“已登录 · 模型模拟”。

复现：按“配置 Sign in with ChatGPT 构建”设置获批参数并重新构建。点击“登录 ChatGPT”，完成系统认证窗口后确认按钮变为“已登录”，再退出并确认 Keychain 项被删除。获得套餐调用授权后才实现独立正式 provider，并分别实测无网页聊天与网页摘要。

### 2. 官方历史与原线程续聊

状态：未实现，不能把扩展自己的消息声明为官方 ChatGPT 历史。

证据：当前扩展没有对话列表、官方消息读取或原线程写入接口。会话只存在于面板运行期并使用扩展生成的 `conversationId`。

复现：仅在 OpenAI 提供受支持的官方会话读写接口后进行。使用同一账号和工作区在 iPhone 创建一条唯一命名的测试对话，在 Safari 扩展列出并打开该对话，追加一条消息，再回到 iPhone 确认同一线程出现新增消息。

### 3. 官方 ChatGPT 调用 Safari

状态：未实现。当前原型只处理用户在 Safari 工具栏发起的操作。

证据：没有向官方 ChatGPT 网页注入脚本，没有桌面端集成或外部扩展注册代码。现有原生消息通道只用于自有扩展的登录状态与 Keychain，不构成官方 ChatGPT 反向调用能力。

复现：OpenAI 明确支持 Safari 或提供受支持的扩展注册机制后，分别测试网页版与桌面端。每条路径都要从官方对话选择 Safari 或点名具体标签页，Safari 仅在当前站点授权范围内执行任务，并把结果写回原官方对话。

### 4. 长期安装

状态：GitHub Actions macOS 构建已配置。生成的 CI 产物使用 ad-hoc 签名，未使用 Apple Developer 身份，也未公证。

证据：本地 Linux 环境没有 `xcodebuild`、`swift`、Safari、Apple Developer 身份或签名资产。工作流会在 GitHub 的 macOS runner 执行 Xcode 转换、测试、ad-hoc 签名、内嵌扩展校验和构建，并保留构建日志与 artifact。

复现：按“Safari 临时加载”生成容器项目并在 macOS 26+ 实机运行。配置正式 Bundle ID 和签名后完成公证或 App Store 流程，退出 Safari 后重新打开验证一次，再重启 macOS 验证一次。记录扩展启用状态、站点权限和侧栏是否可正常打开。

正式接入不会读取 ChatGPT Cookie、复用私有请求、注入官方 ChatGPT 页面，也不会把 API Key 或手动 Codex CLI 设置作为最终用户入口。若正式登录凭据需要宿主保存，应通过原生消息交给 macOS 容器并存入 Keychain。

## 尚未完成的实机验收

- Safari 工具栏点击、当前站点授权、内部页面拒绝和 iframe 样式隔离。
- macOS 26+ 上的容器构建、启动及 Safari 退出／重启后的持久安装。
- Business 账号无 API Key 登录（代码已完成、待配置实测）、真实普通聊天和真实网页总结（仍待独立模型授权）。
- iPhone 创建官方对话后在 Safari 原线程续聊，再回到 iPhone 查看新增消息。
- 官方 ChatGPT 网页版或桌面端点名 Safari 标签页并回传结果。

这些项目依赖 Apple 实机、签名资产或尚未提供的 OpenAI 平台权限，当前不应标记为已通过。

## 交付文件

- `extension/`：可交给 Xcode Safari Web Extension Converter 的扩展资源。
- `native/`：Safari 原生消息处理、OAuth PKCE 和 Keychain 实现。
- `fixtures/`：正文、选区、代码、长帖和评论测试页面。
- `test/`：正文提取、请求隐私、生成状态、失败重试和会话隔离测试。
