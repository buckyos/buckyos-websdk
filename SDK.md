# BuckyOS Web(TypeScript) SDK

## BuckyOS SDK的通用流程
```
Step1. Init
Step2. Login 获得访问服务所需要的身份信息
Step3. GetServiceClient($serviceName) 根本上是根据ServiceName和当前Runtime信息，得到最佳的EndPoint
Step4. client.foo() 大部分情况下，是发起 http post调用
```

- Event支持
runtime的简单事件是回调类型的
sub_event(eventid,callback)

buckyos本身的事件，走的是一致性抽象

eventReader = runtime.create_event_reader(event_id_list)
eventReader.read().await
... call xxxClient.get_data()


## 3种Runtime的主要区别

虽然都是TypeScript,但是我们支持3种Runtime
- node : 用来开发app_service, 能力最全面，对标Rust里的AppService / AppClient. 能力一致，系统给的权限不同
- browser : 用来开发webui client, 能力最弱， Rust里没有
- app_runtime : 用来开发运行在BuckyOS App Web容器里的webui client,能力比browser要强。Rust里没有


**最大的区别在于，运行环境所在的机器上，是否存在cyfs-gatweay.** 只要有cyfs-gateway, 就意味着app能通过下面可信链路访问
```
sdk --local_http--> cyfs-gateway --rtcp-->service
```


## 获得身份的方式不同

- node (AppService/AppClient) ： 通过 启动SessionToken -->verify-hub.login_by_jwt() 获得稳定的双Token,并自己管理刷新
- browser: 通过SSO登录，并获得httpOnly的cookie和account_info+access_token,所有流量都会通过ZoneGateway对RefreshToken的鉴权后到达Verify-hub
    SDK里可以看到account_info + access_token, 可以主动用access-Token向kapi发送请求。 (kapi通常不看refresh-token)
    可以主动调用logout(),来让当前app回到未登录的状态

- app_runtime : 总是能getAccountInfo()成功，并且不会调用login() 
  考虑到开发的便利性，在浏览器里能运行的代码，都能直接在app_runtime里运行。
  主动调用logout()会主动清除当前app的登录状态，但掉login的时候，用的是钱包SSO

> 获得身份还包括获得当前的zoneid,appid等基础runtime信息

### AppService 身份契约

AppService 不从 `AppDoc.name` 或 `app_instance_config` 推导身份。node-daemon/app_loader 必须注入：

- `BUCKYOS_APP_DID`：规范 App DID
- `BUCKYOS_APP_ID`：AppDID 的 raw hostname
- `BUCKYOS_APP_INSTANCE_ID`：`${appId}@${ownerUserId}`
- `BUCKYOS_OWNER_USER_ID`
- `BUCKYOS_DATA_DIR`：绝对路径
- `BUCKYOS_APP_TOKEN` 是设备为本次启动签发的一次性登录断言。

SDK 初始化时会校验这些字段彼此一致，并通过 `getAppDid()`、`getAppId()`、`getAppInstanceId()`、`getAppDataDir()` 暴露解析结果。

从 `buckyos/node` 调用 `await buckyos.initBuckyOS()` 后，`await buckyos.login()` 用断言向 Verify Hub 换取绑定当前实例的会话和刷新令牌。并发登录或续期共享同一次交换。已自行交换令牌的服务仍可在初始化时传入 `sessionToken` 和 `refreshToken`，不要再次使用断言。

## 建议的 SDK API 命名

为了避免在一个函数内部反复区分 `RuntimeType`，SDK 实现建议按登录链路直接暴露不同名字的入口：

- `loginByRuntimeSession()`
  - `AppClient` / `AppService` 使用
  - 含义是“拿当前 runtime 已具备的身份材料，向 verify-hub 换稳定双 token，并负责续期”
- `loginByBrowserSSO()`
  - `Browser` / `AppRuntime` 使用
  - 含义是“走浏览器交互式 SSO / 钱包 SSO 流程”
  - 行为应该是当前窗口直接跳转到 SSO 页面，而不是弹窗
  - 触发跳转后不需要判断返回值；SSO 成功跳回原页面后，再通过 `getAccountInfo()` 读取当前登录态
- `loginByPassword()`
  - 显式表示“走 verify-hub.login_by_password”
  - 底层请求必须包含结构化 `AuthTarget`；普通 App 使用
    `{ kind: 'app', app_instance_id: '<appId>@<ownerUserId>' }`，系统服务使用
    `{ kind: 'system', service_id: '<serviceId>' }`
  - 高层 SDK 可从初始化配置中的 `appInstanceId` 构造 App target，也允许调用方显式传入 target

`VerifyHubClient` 的 `loginByJwt()`、`loginByPassword()` 和 `sudoByPassword()` 同样要求
`target`，`verifyToken()` 使用可选的 `expected_target`。客户端只序列化协议声明的字段，以匹配
verify-hub 的严格字段解析。

Runtime 优先使用 `appInstanceId`，并可为 `AppClient` / `AppService` 从
`appId + ownerUserId` 构造 App target；需要 System 身份的调用方必须通过
`BuckyOSConfig.authTarget` 明确提供 System target，并确保 `service_id` 与 runtime 的 `appId` 一致。

兼容层可以保留：

- `login()`
  - 作为“按当前 runtime 选择默认登录方式”的别名

## AuthClient 的边界

- `AuthClient` 只应该在浏览器 SSO 环境里创建
- 它只接收 Zone hostname，构造仅带 `redirect_url` 的 SSO 登录 URL，登录目标由 Gateway 路由确定
- 它会触发当前窗口跳转
- 不再担弹窗通信或跨窗口 `postMessage` 回传 token 的逻辑

## 访问系统服务的方法

- node: 通常是直接访问 cyfs-gateway的(127.0.0.1:3180/kapi/$service_name),但也允许直接服务的端口 
- browser: 肯定是 http(s)://$apphsotname/kapi/$service_name， 是唯一一个刚需依赖ZoneGateway和https协议的访问
- app_runtime: 访问的是  http://127.0.0.1:3180/kapi/$service_name 或  http(s)://$apphsotname/kapi/$service_name,取决于这台机器上有没有安装有可信设备身份的cyfs-gateway

### 同时使用多个 Zone

`initBuckyOS` 把一个页面绑定到一个 Zone。要在一个页面里访问多个 Zone 时，按 Zone 建一组客户端，它不读全局运行时：

```ts
import { createZoneClients } from 'buckyos'

const zone = createZoneClients({ zoneHost: 'alice.example', userId: 'alice', fetcher, sessionTokenProvider })
await zone.msgCenter.notifySummary()          // 未处理的通知数和消息未读数
await zone.rpc('control-panel').call('apps.list', {})
```

请求都经传入的 `fetcher` 发到 `https://<zoneHost>/kapi/<service>`。`fetcher` 自己带会话时不用给 `sessionTokenProvider`，token 就不进页面。

### 控制 AICC 任务输入快照

AICC 协议版本 3 新增了任务输入保护。若应用要求 Task Manager 仅保存输入摘要，先用 `aicc.routeResolve` 做不带输入内容的预检。只有响应的 `supports_task_input_omission === true` 时才提交推理，并在推理请求中传入 `task_options: { omit_input: true }`。旧服务没有这个字段时，应停止提交。

支持该能力的 AICC 会在本地任务输入中自动隐藏含 `ResourceRef`（`kind: 'base64'` 或 `kind: 'url'`）的整个请求，省略 `omit_input` 或设为 `false` 也不会保存原文。其他输入（如纯文本）可用 `omit_input: true` 获得相同保护。跨 Zone 调用另一个 AICC 时，显式的 `omit_input: true` 会继续传给上游，上游合同版本低于 3 或未知时拒绝向其发送。

受保护任务的进度仅保留状态和可识别的流式文本增量，不转发上游原始事件或错误正文。最终业务结果仍可读取。该保护只适用于新任务，不清理历史记录，也不影响可能包含隐私信息的 `INFO` 诊断日志。

### 查询和取消 AICC 即时推理

`helperLlmChat` 和 `chatCompletionsCreate` 仍返回 Promise。如果应用可能在回复到达前结束等待，可以改用
`helperLlmChatWithHandle` 或 `chatCompletionsCreateWithHandle`。它们会立即提交一次推理并返回句柄。
原请求的 Promise 是 `handle.result`。每次独立推理使用一个新幂等键，可传入 `idempotency_key`，省略时由 SDK 生成。
若运行环境缺少 `crypto.getRandomValues`，请显式传入唯一的 `idempotency_key`。
查询和按句柄取消需要服务端支持 AICC 协议版本 2 新增的 `inference.lookup`。旧服务端拒绝查询时，句柄会保留原推理结果，不会自动重发推理。

下面的应用已经登录。它最多等 15 秒，超时后直接采用本地规则，并在后台尝试取消。迟到的结果不会触发第二次落子。

```ts
import { buckyos, aiccTextMessage } from 'buckyos'

const aicc = buckyos.getAiccClient()
const handle = aicc.helperLlmChatWithHandle({
  logical_model: 'llm.chat',
  execution_mode: 'immediate',
  messages: [aiccTextMessage('user', '五子棋开局，建议第一手落在哪里？')],
})

let timer: ReturnType<typeof setTimeout>
const timeout = new Promise<undefined>(resolve => {
  timer = setTimeout(() => resolve(undefined), 15_000)
})
const reply = await Promise.race([handle.result, timeout]).finally(() => clearTimeout(timer))
if (reply === undefined) {
  // 在这里按本地规则提交这一手，不等待取消结果。
  void handle.cancel().then(attempt => {
    console.log(handle.idempotencyKey, attempt.outcome, attempt.accepted)
  }).catch(console.error)
} else if (reply.status === 'succeeded') {
  // 在这里校验并采用建议。
  console.log(reply.message)
}
```

- 超时只结束应用等待。只有 `attempt.accepted === true` 表示 AICC 已受理本次取消。`await handle.result` 可能正常返回 `status: 'failed'` 且 `error.code: 'cancelled'` 的响应，也可能抛出 RPC 异常。
- `handle.cancel()` 先查询，查不到时最多再查三次。结果 `not_found` 表示尚未找到可见任务，可以稍后再次调用 `cancel()`。并发取消会合并，查询和取消都不会重发提示词。
- `outcome` 还可能是 `already_ended`（任务已结束）、`accepted`（AICC 已受理）、`unsupported`（AICC 明确返回此任务不支持取消）或 `not_accepted`（未受理）。网络错误和权限错误会抛出异常。已知任务号时也可直接调用 `aicc.cancel(taskId)`。
- `attempt.status` 是最近一次查询的快照。受理后用 `await handle.getStatus()` 重新查询。`upstream_cancel` 分别表示未知（`unknown`）、上游没有取消接口（`unsupported`）、可以请求取消（`available`）、已结束（`ended`）或已确认停止（`stopped`）。上游不支持取消时，AICC 仍可能受理本地取消。

要在应用重启后核对用量，保存方法名和 `handle.idempotencyKey`，用相同身份只读查询。方法名可用
`AICC_AI_METHODS` 中的推理方法或 `helper.llm_chat`、`helper.text_to_image`、`helper.video_generate`。

```ts
const key = handle.idempotencyKey
const status = await aicc.lookupInference({ method: 'helper.llm_chat', idempotency_key: key })
if (status.usage_status === 'reported') console.log(status.usage)
if (status.task_id) {
  const events = await aicc.queryUsage({
    time_range: { kind: 'last1d' },
    filters: { idempotency_keys: [key], task_ids: [status.task_id] },
    output_mode: 'events',
  })
  console.log(events.events)
}
```

`usage_status: 'unknown'` 或指定时间段还没有用量事件时，保留未知状态。取消后也可能一直缺少上游用量，不能按零用量结算。

## 运行环境与能力清单

```ts
import { getRuntimeEnvironment } from 'buckyos'

const { container, formFactor, capabilities, platform } = getRuntimeEnvironment()
```

- `container`：`browser`（浏览器，包括 Desktop 里的 iframe）、`desktop-app`、`mobile-app`（BuckyOS 客户端的窗口或全屏容器）。
- `formFactor`：`desktop` 或 `mobile`。
- `platform`：只在客户端里有。
- `capabilities`：这里能用的能力。应用按这份清单决定提供什么功能，不要靠平台或 UA 去猜。

| 能力 | 含义 |
| --- | --- |
| `window.native` | 应用在独立的原生窗口里 |
| `notify.system` | 通知会变成操作系统的提醒。应用发通知不变，仍用 `MsgCenterClient.notifySend` |
| `app.open` | 可以打开别的应用 |
| `audio.background` | 客户端能让页面在后台继续播放 |
| `audio.record` | 可以录音（浏览器里用 `MediaRecorder`） |
| `media.session` | 系统的媒体控制可用 |

浏览器里列的只是页面自己能做到的。外面的 Desktop 提供什么，看 App Frame 握手给的 `init.shellCapabilities`。

客户端注入 `window.BuckyApi`（类型 `BuckyApi`、`BuckyApiEnv`，用 `getBuckyApi()` 取）。应用一般不直接用它，SDK 会在下面这些接口里自己选通道。`RuntimeType.AppRuntime` 仍然表示“有 `window.BuckyApi`”。

## 应用页面与宿主（App Frame）

`buckyos/app-frame` 的 `AppFrameClient` 连接应用和它的宿主。Desktop 里宿主是外面的页面，走 iframe 的 postMessage；客户端里应用是顶层文档，走 `BuckyApi`。应用不用区分：

```ts
import { AppFrameClient, embedderOrigin, originInZone } from 'buckyos/app-frame'

const zone = buckyos.getZoneHostName()!
const systemOrigin = `${location.protocol}//${zone}`
const frame = new AppFrameClient({
  shellOrigin: embedderOrigin(origin => originInZone(origin, zone)) ?? systemOrigin,
  systemOrigin,
  onInit: init => { /* init.theme、init.locale、init.presentation、init.container … */ },
  onBack: () => goBack(),
  onHeaderEvent: event => { /* 见下 */ },
})
```

- `init.presentation` 为 `tab` 时，应用在宿主的一个标签页里，外层导航由宿主画，应用去掉自己的那一层。
- `init.theme.accent` 是这个 Zone 的主题色，主题变化时 `onTheme` 会再给一次。
- 在 Web Desktop 中打开带 `#fragment` 的页面时，应用可直接读取原始 `location.hash`。当前 `AppFrameClient` 从 iframe 名称读取握手标识。只从 `#bfp` 读取标识的旧 SDK 需要升级才能在这种入口完成握手。
- `selectContent()` 选文件：宿主提供选择器就用宿主的，客户端没有时把 Zone 的 `/embed/sysdlg/select` 嵌在应用页面上，所以要给 `systemOrigin`。
- `shareContent()` 打开系统分享窗口，拉起方式与 `selectContent()` 相同。见下面“分享内容”。
- `openContent()` 的 `hints` 可以带 `schema`，说明一个原生 JSON 对象（`jobj`）是什么格式，例如 `notes.page.v1`。系统按 `content_handlers` 里声明的 `schema` 找能打开它的应用。只对 `object-id` 来源有效。

### 让应用的服务读用户的一个文件夹

页面在用户面前时，用用户的会话读写文件，不需要授权。应用的服务要在用户离开后继续读某个文件夹，才需要请用户开放它：

```ts
const picked = await frame.selectContent({ mode: 'folder', grant: { ops: ['list', 'read'], ttl: 30 * 86400 } })
if (picked.action === 'selected' && picked.grant) await saveOnServer(picked.items[0].source, picked.grant)
```

```ts
// 应用的服务里，用应用自己的会话
const files = new NfspClient({ baseUrl, sessionToken: async () => appSessionToken, grant: capId })
await files.hello()
```

- 只能读，必须有期限（60 秒到 365 天，缺省 30 天）。`ops` 只写 `['list']` 时能列出名称、大小和时间，不能打开内容。
- `capId` 只对这个用户的这个应用有效，不是凭据，可以存进应用的数据库。文件夹改名或移动后仍然有效。
- 用户随时可以在“设置 › 文件权限”里收回，一分钟内生效。之后请求返回 `PERMISSION_DENIED`（`reason` 为 `grant_revoked`、`grant_expired` 或 `not_granted`），应用应提示用户重新选择，不要反复重试。
- 带着 `grant` 的 `NfspClient` 也可以用 `shareCreate()` 分享这个文件夹里的内容（`ops` 要有 `read`），文件夹之外的一律拒绝。没有 `grant` 时，应用的服务不能按路径分享文件，请在页面里用下面的 `shareContent()`。收回授权不会停止已经发出的链接。
- 旧版 Zone 不认识 `grant`，`selectContent()` 以 `invalid_params` 拒绝。

### 分享内容

```ts
const result = await frame.shareContent({
  source: { kind: 'bucket', bucketId, key: 'pages/42.html', version },   // 或 cyfs-path、object-id、images
  title: '旅行计划', caption: '下周的安排', preferred: 'link',
})
if (result.action !== 'cancelled') remember(result.shareId)
```

- 只能分享应用和当前用户都读得到的内容。桶里的内容必须指明版本，分享的是那一刻的内容，之后再改原文件不影响已分享的。
- 谁能打开、保留多久由用户在窗口里决定。返回值只说明生成了链接（`link`）还是交给了别的应用（`handed_off`），没有收件人，也不说交给了哪个应用。
- 应用可以用自己的会话按 `shareId` 查询自己发起的分享，看不到用户的其他分享。自己生成的链接能查到地址，也能停止。已经交接出去的只能查到“已交接”，查不到后来有没有发布，也不能停止。

一次分享几张图片：先用 `ndm.importFiles()` 上传，等 `ndm.ensureUploaded()` 完成，再把对象 ID 按想要的顺序交出去。

```ts
await frame.shareContent({
  source: { kind: 'images', objectIds: [first, second, third] },   // 1 到 9 张
  caption: '京都三日', preferred: 'homestation',
})
```

- 几张图片是一次分享：用户确认一次，配文一份，`shareId` 一个。发到 HomeStation 是一条动态，发到 MessageHub 是一条消息，顺序不变。选择生成链接时，对方打开的是一个按顺序排列的图片文件夹。
- 有一张不是图片、还没上传完或不是这个应用的，整组都不会分享，窗口会告诉用户是第几张。有一张超过目标应用的附件上限（目前 32 MiB）时，窗口会说明原因，改为把整组的链接放进动态或消息。
- 旧版 Zone 不认识 `images`，`shareContent()` 以 `invalid_params` 拒绝。这时可以请用户选一张，改用 `object-id`。
- 不要再用 `openApp()` 给 HomeStation 传 `compose.attachments`。HomeStation 会保留文字，并提示用户有几个附件没有带过来。

### 在应用内按业务键打开 Agent 会话并确认发送

例如一局棋用一个 `conversationKey`，每手棋用一个 `requestId`。发送前先把这两个 ID 和本手输入一起存好。以下示例在应用登录后执行，页面中有一个 `<iframe id="agent"></iframe>`。

```ts
import { buckyos } from 'buckyos'
import { ConversationEmbed } from 'buckyos/app-frame'

const iframe = document.querySelector<HTMLIFrameElement>('#agent')!
const embed = new ConversationEmbed({
  systemOrigin: `${location.protocol}//${buckyos.getZoneHostName()}`,
  frame: () => iframe,
  init: {
    target: { kind: 'agent', conversationKey: 'game:12', title: '第 12 局', memoryMode: 'no_read_write' },
    theme: 'light', locale: 'zh-CN',
  },
  onState: state => console.log(state.sessionId, state.created),
  onReceipt: receipt => console.log(receipt.requestId, receipt.status),
})
iframe.src = embed.url

const move = { requestId: 'move:1', text: '黑棋落在 H8，请下白棋。' }
const receipt = await embed.sendWithReceipt(move)
if (receipt.status === 'unknown') {
  const current = await embed.getRequestStatus(move.requestId)
  console.log(current.status, current.error)
}
```

- 同一个用户、应用、Agent 下，相同业务键重开原会话。新建时才用 `title`，更换记忆模式会报冲突。每次都需要新会话可改用 `newSession: true` 并去掉 `conversationKey`。两者都省略时继续按最近活跃会话选择。
- `queued` 表示 SDK 本地排队。`accepted` 表示系统受理并返回 `sessionId` 和 `messageId`。要跟踪该手的状态，可随时按请求号查询。页面刷新后先重开原会话，直接调用 `getRequestStatus`，跳过示例里的发送步骤。
- 请求号和业务键去除首尾空白后各为 1 到 128 个 Unicode 字符，不能含控制字符。保留期内，同一用户、应用、会话里重试要复用原请求号和输入。换内容会报 `conflict`。查不到记录时，原请求可能仍在提交，也可能已过保留期。查询本身不会发起推理。
- 根域未登录时，系统页可通过 `onState` 报告 `login_required`。此时尚在 SDK 排队的带回执请求返回 `failed` 和 `login_required`，登录后可用原号再试。旧版 `send` 仍排队等握手，SDK 不会把带回执的请求自动转成普通发送。
- 每次调用默认等待 30 秒，含握手时间，可用 `receiptTimeoutMs` 调整。移除 iframe 时调用 `embed.dispose()`。超时和关闭都不能撤回已提交的输入。

会话归属、保留期及错误恢复见[嵌入会话协议](https://github.com/buckyos/buckyos/blob/main/sdk/zh_CN/app-conversation-embed.md)。

### 经 Desktop 与其他应用交付内容（`transfer.v1`）

不同子域的应用之间，浏览器不保证原生拖放能到达对方。给 `AppFrameClient` 传 `transfer` 处理器就声明了 `transfer.v1`；宿主也列出它时，握手后 SDK 自己建一条 `MessageChannel` 交给宿主，之后的传输消息都走这个端口（客户端里走 `BuckyApi`，本机 `File` 过不去）。

```ts
const frame = new AppFrameClient({ shellOrigin, transfer: {
  onAvailable: () => offerSelection(),
  // 只看种类、格式和操作，不读取、不改动任何东西
  onProbe: probe => ({ targetId: 'cursor', action: '插入到光标处', accept: [{ itemKey: '0', format: 'text/plain', operation: 'copy' }] }),
  onDeliver: async delivery => { /* 落点按 delivery.at 再核对一次后提交 */ return { status: 'done', items: delivery.items.map(i => ({ itemKey: i.itemKey, status: 'done' })) } },
  onRead: read => read.items.map(i => ({ ...i, value: selectedText })),
} })
const reply = await frame.offerTransfer({ purpose: 'drag', items: [{ kind: 'text', formats: ['text/plain'], operations: ['copy'], inline: { 'text/plain': selectedText } }] })
// 选区变了或没了：frame.withdrawTransfer(reply.offerId)
```

- 登记后，用户用 Desktop 在窗口标题栏画的“拖到其他应用”手柄（拖动，或轻触后再轻触目标窗口）或目标窗口菜单里的“粘贴桌面对象…”把它交给另一个应用。应用自己报告的坐标和松手不算数。
- 格式用剪贴板规范 §2.1 登记的名字。值：文本和 JSON 格式是字符串，`application/vnd.buckyos.content-refs+json` 是该项的 `ZoneContent`，`files` 是 `File`。
- 同一个 `operationId` 的投递 SDK 只交给 `onDeliver` 一次，重发和 `transfer.status` 都得到第一次的结果。错误码 `unsupported`、`stale`、`denied`（`TransferError`）。

### 接收其他 App 的分享（`share`）

用户在手机上的其他 App 里分享到 BuckyOS 后，客户端列出能接收的应用；用户选中你的应用时，内容经 App Frame 交过来。应用要做两件事。

第一，在 `dapp_meta/app.json` 的 `content_handlers` 里声明接收什么：

```json
{ "handler_id": "share-text", "version": 1,
  "selectors": [{ "mime": "text/plain" }, { "objType": "cyfile", "mime": "text/*", "maxSize": 16777216 }],
  "intents": { "share": { "entry": { "type": "web", "path": "/" }, "window": "reuse", "multiSource": true, "priority": 60 } } }
```

文字按 `text/plain` 匹配，链接按 `text/uri-list`，文件按 `objType: cyfile` 加自己的 MIME；识别出结构化数据时还有 `schema`（例如 Google Maps 的地点 `PLACE_SCHEMA`）。每一项都要匹配上才会列出你的应用，没写 `multiSource: true` 的只接收一项。

第二，给 `AppFrameClient` 传 `onShare`：

```ts
const frame = new AppFrameClient({ shellOrigin, systemOrigin,
  onShare: async share => {
    // share.items：{kind:'text',text} | {kind:'link',url,title?,text?} | {kind:'file',name,mime,size,read()}，都可能带 data
    for (const item of share.items) if (item.kind === 'file') addDraftFile(await item.read())
    showDraft(share)          // 预填，等用户确认
    // 返回 false 表示不收这一次
  },
})
// 用户确认，内容已经发送或写入，文件也传完之后：
frame.shareResult(share.requestId, 'done')
// 用户放弃：
frame.shareResult(share.requestId, 'canceled')
```

- 只预填，不要收到就发送或写入；应用已经开着时，保留用户没提交的输入。
- 页面刚打开和已经打开时都走 `onShare`，同一个 `requestId` 只来一次。
- `read()` 得到的 `File` 与用户从本机选的一样。报告 `shareResult` 之后就不能再读；失败时抛出 `ShareError`，`code` 为 `expired`（分享已结束）或 `failed`。
- 报告 `done` 后客户端退到后台，用户回到原来的 App。
- 页面有 service worker 时，不要缓存或改写 `/.buckyos/share/` 下的请求。
- 目前只有 Android 客户端接收系统分享。

`buckyos/content` 里有客户端用的另一半：`recognizeShare`（从文字里认出链接和地点）、`shareTraits`、`resolveContentHandlers(registry, defaults, traits, 'share')`、`readShareMessage`。

### 打开应用

```ts
const reply = await frame.openApp({ app: 'messagehub', path: '/?notify=n1' })
if (!reply.ok) { /* reply.code: not_found | denied | unsupported */ }
```

| 字段 | 含义 |
| --- | --- |
| `app` | app_id。系统应用用系统应用清单里的 id，例如 `files`、`messagehub` |
| `path` | 相对于目标应用入口的页面地址，以 `/` 开头，可以带查询参数和片段。例如 Message Hub 的 `/?notify=n1` 对应 Zone 上的 `/messagehub?notify=n1`。 |
| `window` | 窗口路径，由应用自己定义，同一路径指同一个窗口；空串指主窗口 |
| `mode` | `reuse`（缺省）或 `new` |
| `zone` | 目标 Zone 的 DID，不写就是应用自己的 Zone |

`openApp` 不会 reject。宿主没有列出 `app.open` 时返回 `unsupported`；十秒内最多五次，多的返回 `denied`。独立标签页里它打开目标应用在 Zone 根域上的独立页面 `/app/<app><path>`（`path` 是 `/?…` 时为 `/app/<app>?…`；Desktop 把系统应用转到它的地址，例如 `/messagehub?…`，把已安装的应用转到它自己的站点），和 Desktop 的独立页面一样开在以窗口 ID（`appWindowId`）命名的标签页里：同一个窗口就是同一个标签页，带 `path` 时才进入该页面，`mode: 'new'` 开新标签页；没有用户手势时浏览器不开标签页，当前标签页直接过去。这时不能指定别的 Zone。

打开到哪个窗口由应用的窗口声明决定（AppDoc 的 `window`，写法见 [PIKG 模块](doc/modules/pikg.md)）：

| 声明 | 请求 | 结果 |
| --- | --- | --- |
| `single`（缺省） | 任意 | 已有窗口就置前，带 `path` 且和当前页面不同就在其中进入该页面；没有就新建 |
| `multi` | 不带 `window` | 最近用过的窗口置前，带 `path` 时同上；没有就新建 |
| `multi` | 带 `window` | 这个路径的窗口已存在就置前，否则新建 |
| `multi` | `mode: 'new'` | 新建。路径被占用时加 `~2`、`~3`… |

规则只有一份，在 `buckyos/open-app` 的 `resolveOpenApp`，宿主（Desktop 和客户端）都调它；`tests/open_app_vectors.json` 是它的用例。同一模块还有窗口 ID（`appWindowId`）、声明的宽容解析（`readAppWindowDeclaration`）和 `buckyos://app.open?v=1&zone=…&app=…` 的读写（`formatAppOpenUrl`、`parseAppOpenUrl`）。

### 在浏览器中打开应用站点

有独立站点的应用通过 AppDoc 的 `window` 声明支持的打开方式。站点的 CSP 或 X-Frame-Options 禁止 Desktop 嵌入时，写 `"window": { "browser_open_modes": ["tab"] }`。这样电脑和手机浏览器都直接打开独立网页。必须依赖 Desktop 窗口的应用可以只声明 `["desktop"]`。

两种方式都支持时，省略 `browser_open_modes` 或列出两种方式。用 `desktop_browser_open` 和 `mobile_browser_open` 分别指定电脑和手机浏览器的偏好。例如，以下站点在电脑上默认独立打开，在手机上默认嵌入 Desktop，用户可以从手机窗口标题栏菜单在新标签页打开站点。

```json
{
  "window": {
    "browser_open_modes": ["desktop", "tab"],
    "desktop_browser_open": "tab",
    "mobile_browser_open": "desktop"
  }
}
```

两种方式都可用且没有偏好时，电脑浏览器默认在 Desktop 内打开，手机浏览器默认打开独立网页。手机浏览器在没有用户手势时会在当前页跳转。原生客户端忽略这些浏览器设置。独立网页没有 AppFrame 宿主，应用不会收到 `onInit`，`setHeader` 不起作用，标题由页面自己画。

`readAppWindowDeclaration` 保留有效的声明和数组顺序，忽略无效的方式列表以及超出有效列表的偏好。打包时会严格校验，详见 [PIKG 模块](doc/modules/pikg.md)。

### 移动端的 Header

在手机桌面窗口和原生手机客户端里，宿主绘制唯一的标题行。应用声明标题行的内容即可。电脑桌面窗口忽略这些标题声明。

```ts
frame.setHeader({
  title: 'Notes',
  subtitle: '12 notes',                                        // 标题第二行
  title_menu: [{ id: 'all', label: 'All', active: true }, { id: 'mine', label: 'Mine' }], // 非空时标题带下拉
  list: { active: false },                                     // 头像/返回右侧的列表按钮，开关应用自己的列表抽屉
  search: { placeholder: 'Search' },
  menu: [{ id: 'export', label: 'Export' }, { id: 'delete', label: 'Delete', danger: true }], // “更多”里应用的部分
  second_row: { kind: 'tabs', items: [{ id: 'recent', label: 'Recent', active: true }, { id: 'starred', label: 'Starred' }] },
  back: true,
})
// 之后只给变化的字段；空数组、null 表示去掉
frame.setHeader({ search: null, second_row: null })
```

第二行有三种：`{ kind: 'tabs', items }`、`{ kind: 'path', items }`（从根到当前位置，最后一项是当前位置）、`{ kind: 'address', value, placeholder?, loading?, secure?, action? }`（可编辑的地址栏）。两种标题类型都显示第二行。

标题和地址行各有一处交给应用自己画的入口：

```ts
frame.setHeader({
  title_panel: { open: false },                                // 标题带下拉箭头，按下只发事件，面板由应用自己画；open 时箭头朝上
  second_row: { kind: 'address', value: 'example.com', action: { id: 'add', label: 'Add', icon: 'plus' } }, // 地址行尾的按钮
})
frame.setHeader({ title_panel: null })                         // 去掉
```

`title_panel` 和 `title_menu` 同时给时以 `title_panel` 为准，宿主不弹菜单。`action` 有 `icon`（图标名，同菜单项的 `icon`）时只画图标，`label` 作无障碍名称；没有 `icon` 时画文字。

用户的操作从 `onHeaderEvent` 回来：`{ kind: 'search', value }`（每次输入变化）、`{ kind: 'item', id }`（tabs / path 的一项）、`{ kind: 'menu', id }`、`{ kind: 'title', id }`（标题下拉菜单的一项）、`{ kind: 'title' }`（没有 `id`：按了 `title_panel` 的标题）、`{ kind: 'list' }`、`{ kind: 'address', value }`（提交的地址）、`{ kind: 'address_action', id }`（地址行尾的按钮）。返回键走 `onBack`。“更多”菜单里宿主的系统项排在应用的项之后，“最小化”是宿主的按钮。

标题类型由窗口声明的 `mobile_header` 决定：`immersive`（全面屏，缺省）的标题行浮在页面上，页面从屏幕顶边开始画；`standard` 的标题行有整条底色，页面从它下方开始。宿主用两个 CSS 变量告诉页面被盖住了多少，页面用它们给首屏顶部和底部留白：

```css
.app-content { padding-top: var(--buckyos-inset-top, 0px); padding-bottom: var(--buckyos-inset-bottom, 0px); }
```

`AppFrameClient` 在握手和每次 `frame.insets` 时把它们设在 `document.documentElement` 上，没有宿主（独立的浏览器标签页）时为 `0px`；`frame.insets` 也作为 `onInsets` 回调给到应用。全面屏的第二行与底部 Tab 在内容向上滚动时收起，宿主靠页面上报的滚动位置判断：

```ts
frame.observeScroll()               // 观察文档滚动
frame.observeScroll(listElement)    // SPA 的内部滚动容器；再次调用改为观察新的元素
```

这些由能力 `header.v2` 表示（`FrameInit.shellCapabilities`）；没有这项能力的宿主不发 `frame.insets`、不处理滚动上报，应用不需要分支。`title_panel` 和地址行的 `action` 由能力 `header.v3`（`HEADER_V3_CAPABILITY`，列出它的宿主也列出 `header.v2`）表示；没有它的宿主忽略这两个字段：标题不带箭头、按了没有反应（同时给了 `title_menu` 时仍弹菜单），地址行尾没有按钮。

## 音频

```ts
import { acquireBackgroundAudio, audioCapabilities, startRecording, stopRecording, getRecording } from 'buckyos'

audioCapabilities() // { background: 'native' | 'media-session' | 'none', record: 'native' | 'browser' | 'none' }
```

后台播放：声音仍由页面里的 `<audio>` 发出，申请只是让客户端不要停掉它。浏览器里退回 Media Session，什么都没有时是空操作。

```ts
const handle = await acquireBackgroundAudio({ title: 'Song', artist: 'Band', artwork: '/cover.png' })
handle.onCommand(command => { /* play | pause | stop | next | previous */ })
audio.onpause = () => handle.update({ playing: false })
audio.onplay = () => handle.update({ playing: true })
await handle.release() // 播放结束后必须释放
```

一个页面只有一个申请，再次申请会替换前一个。

录音：一次录一个。客户端里录成本地文件；浏览器里用 `MediaRecorder`，结果只在页面的内存里，页面关掉就没有了。

```ts
await startRecording({ title: 'Memo' })       // pauseRecording() / resumeRecording() / getRecordingStatus()
const { id } = await stopRecording()
const { blob } = await getRecording(id)        // listRecordings() / deleteRecording(id)
onRecordingState(status => { /* idle | recording | paused | interrupted */ })
```

失败时抛 `AudioError`，`code` 为 `unsupported`、`denied`、`busy`、`not_found`、`invalid_state` 或 `failed`。

## 管理状态数据
- node : 
    - app_service:以服务器的角度，考虑使用/config/或cyfs:// 来保存数据。
    - app_client:通常没有长期状态需要使用,直接用client的文件系统就好(node生态自带)
- browser: 基本只能用IndexDb和LocalStorage，这是Cache
- app_runtime: 除了使用IndexDb和LocalStorage的空间更大外，还可以使用本地的ndn_store/ndn_cache, 来改进NamedData的传输效率

> 这里的状态数据特指“由内核提供，不依赖特定服务“的状态存储

### AppService 按名访问受管 RDB

`buckyos/node` 导出 `buckyos.openRdb`、同名独立函数、`RdbError` 和相关类型。浏览器通过应用的业务 API 访问数据。不要对外暴露 SQL、应用会话或数据库句柄。

声明实例后，新版节点在原生脚本和容器 Worker 启动时注入私有 `BUCKYOS_RDB_ENDPOINT`。节点校验设备断言对应的 Verify Hub 会话、当前授权和安装规格。旧节点缺少入口时，SDK 抛出 `rdb_unavailable`，不会从 `BUCKYOS_DATA_DIR` 猜路径或另建数据库。详见 [#880](https://github.com/buckyos/buckyos/issues/880)。

在 `dapp_meta/app.json` 中按名称声明实例，业务表版本从 1 开始。普通应用的分区可选 `user_data` 和 `cache`，后者只用于可重建的数据。省略列表默认使用 `user_data`。列表不能为空或重复。实例名不能用 `con`、`nul`、`com1` 等 Windows 设备名。通常省略 `connection`，节点使用分区目录下的 `<实例名>.db`。如果填写，路径要在 `$partdata/` 下，可使用 `$partition` 和 `$instance`。只用 `user_data` 的实例也可以写 `$appdata/`。各实例的数据库文件不能相同，也不能互相嵌套。节点比较路径时不区分大小写。离线 `pikg doctor` 检查清单，`rdb_backend` 的 `skipped` 表示尚未探测目标节点。首版需要 SQLite，暂不支持的后端返回 `unsupported_backend`。

```json
{
  "service_config_tips": {
    "rdb_instances": {
      "games": {
        "backend": "sqlite",
        "version": 1,
        "partitions": ["user_data"],
        "schema": {
          "sqlite": "CREATE TABLE claims (game_id TEXT NOT NULL, revision BIGINT NOT NULL, request_id TEXT NOT NULL UNIQUE, PRIMARY KEY (game_id, revision))"
        }
      }
    }
  }
}
```

```ts
import { buckyos } from 'buckyos/node'

await buckyos.initBuckyOS()
await buckyos.login()
const db = await buckyos.openRdb('games', { partition: 'user_data' })

async function claim(gameId: string, revision: bigint, requestId: string) {
  return db.transaction(async tx => {
    const { rowsAffected } = await tx.execute(
      'INSERT INTO claims (game_id, revision, request_id) VALUES ($1, $2, $3) ' +
      'ON CONFLICT (game_id, revision) DO NOTHING',
      [gameId, revision, requestId],
    )
    const [row] = await tx.query(
      'SELECT request_id FROM claims WHERE game_id = $1 AND revision = $2',
      [gameId, revision],
    )
    return { acquired: rowsAffected === 1, requestId: row.request_id }
  })
}

// 在服务停止、退出登录之前调用 await db.close()
```

同一局的同一版本只能领取一次。等事务提交成功，只有拿到 `acquired: true` 的调用方才发送消息。领取记录证明取得了发送权，消息是否受理要另查回执。

- `openRdb(name, { partition?, create? })` 仅传实例名和可选的分区、首建 DDL。多分区未指定时由节点报 `partition_ambiguous`。节点按登录实例的已安装规格选库，句柄只公开 `backend`、`version`、`partition` 和操作方法。
- `query` 返回按列名组织的 `RdbRow[]`，`execute` 返回 `{ rowsAffected: number }`。一次传一条语句，用 `$1` 到 `$n` 绑定参数数组。SDK 原样传 SQL，由节点驱动根据预编译结果检查语句和参数。值支持 `null | string | number | bigint | Uint8Array`，整数超出 JS 安全范围时须传有符号 64 位 `bigint`，不接受非有限数。
- 同一个句柄按调用顺序执行。事务回调里只用 `tx.query` 和 `tx.execute`，不要嵌套或在回调外复用 `tx`。任何一步失败都会请求回滚，即使回调捕获了语句错误。重复 `close()` 共用一次关闭请求。
- 用 `RdbError.code` 和 `retryable` 判断失败。提交或独立写入响应丢失时返回 `outcome_unknown`，SDK 不重放写入或回调。关闭原句柄，重新打开后按业务唯一键查证，再决定后续动作。
- 按节点契约，全新空库才执行匹配后端的 `schema` 并同时写入版本。清单未附 DDL 时可传 `create: { sqlite: ddl }`，两者均缺时报 `schema_required`。同版本重开不重建，已有库版本不明或不匹配时报 `schema_mismatch`。应用随包提供业务迁移和失败回滚，系统负责底层备份和恢复。已有私有库需要显式导入并核验数据。

#### 脚本应用升级受管库

单节点、单实例的脚本 dapp 可在 `dapp_meta/app.json` 的 `service_config_tips` 同时声明 `rdb_instances` 和 `rdb_upgrade`。源文件仍用版本 1。新版 `pikg doctor` 校验声明，`pikg build` 为此类包生成 AppDoc v2，旧节点会拒绝。省略声明时继续生成 AppDoc v1。同格式更新继续使用原库。

```json
{
  "rdb_instances": {
    "library": {
      "backend": "sqlite",
      "version": 2,
      "partitions": ["user_data"],
      "schema": {
        "sqlite": "CREATE TABLE assets(id INTEGER PRIMARY KEY,title TEXT NOT NULL,deleted INTEGER NOT NULL); CREATE TABLE sources(id INTEGER PRIMARY KEY REFERENCES assets(id),uri TEXT NOT NULL)"
      }
    }
  },
  "rdb_upgrade": {
    "mode": "offline",
    "resources": [{
      "name": "library", "partition": "user_data", "target": 2, "readable": [1],
      "steps": [{
        "from": 1, "to": 2, "id": "split-photos",
        "digest": "sha256:dbe413fe82ec79bb01ad24793146ea0ce275cb304fbeea955d9adb09436a325d"
      }]
    }]
  }
}
```

列出全部 SQLite `user_data` 库，每库目标格式与 `version` 一致。每步有库内唯一的 `id`、唯一来源格式和应用提供的摘要。用实际转换代码的 SHA-256 替换示例值，代码或规则改变时重算。所有步骤的来源都要在 `readable` 中，每条路径都应到达目标。节点根据实际副本选路径并绑定计划指纹。应用负责执行和校验业务转换。版本号用来选择解码器，副本标识 `copyId` 才能区分同格式的多份数据。

登录后在开始监听和启动后台作业前调用 `await buckyos.prepareRdbUpgrade(prepare, onDrain)`。每次启动都会调用 `prepare(ctx)`。从 `ctx.status` 读取 `reason`（`install`、`start`、`upgrade`、`resume`、`reinstall`、`rollback`）、原部署、目标部署、任务和副本。可随时用 `await buckyos.rdbUpgradeStatus()` 重新查询，未声明时返回 `null`。

接手未完成的迁移时，`ctx.status.inheritedTask` 给出前一任务的 `taskId`、`steps` 和展示进度 `progress`。应用仍须核对目标库中的事务游标。

- `ctx.openSources("library")` 打开该库全部依赖副本，只读。`ctx.openTarget("library")` 打开唯一目标。两者的分区默认为 `user_data`。目标未声明 DDL 时可写 `ctx.openTarget("library", "user_data", { sqlite: ddl })`。首次安装也要建好目标。复用库在准备期只读，就绪后重新打开。
- `offline` 要求在准备回调中完成转换、核验并关闭来源句柄，再调用 `await ctx.releaseSources([copyId])` 解除每份依赖。无法保证跨版排序、关联、去重或分页正确时选此模式。旧依赖未全部解除时，节点拒绝就绪。
- `progressive` 可在准备阶段验证跨版读取、关闭准备事务，保留来源后先服务。准备回调成功返回时 SDK 自动调用 `ctx.reportReady()`，也可显式调用。等待成功后再启用普通 `openRdb` 和作业。准备失败可调用 `await ctx.fail("invalid_album")` 或抛错。错误码不要包含用户数据、路径或密钥。
- 渐进迁移时按新到旧读取，遇到删除标记停止。后台以业务主键做条件写入，每批结果与游标写入目标库同一事务，勿覆盖新编辑。按副本保存独立游标。`ctx.reportProgress({ done, total })` 仅供展示。重启后重取引用，从目标库恢复。确认目标能独立服务后再逐份关闭和释放来源。释放不等于立即删除。
- 可选的 `onDrain(ctx)` 在节点请求停写时触发，停止接收请求，保存进度，关闭句柄。节点超时后可直接撤权。结束观察时调用返回上下文的 `stopWatching()`。中断恢复依赖已提交的本地事务。

完整的 [离线与渐进示例](https://github.com/buckyos/buckyos/blob/main/src/apps/sys_test/rdb_upgrade.ts) 还演示 v2 只迁一半时由 v3 同时读取 v2 和 v1。切换后回退要确认旧包可安全读写当前数据或具备反向转换路径。保留旧库本身无法保住新写入。

#### 与节点对接

节点为每个应用实例提供最多 8 个句柄。节点最多同时持有 64 个物理连接。空闲 5 分钟后释放连接，下次使用句柄时重连原副本，授权失效时拒绝。句柄数达上限时，新请求会淘汰最久未使用的空闲句柄，原调用方收到 `handle_closed` 后需重新打开。SQLite 整数读回为 `bigint`，BLOB 读回为 `Uint8Array`。单次 SQL 最长 64 KiB，结果最多 4096 行、1 MiB，事务时限 30 秒。系统升级不运行应用 SQL。整机备份包含 `user_data`，不包含 `cache`。

每个请求的 kRPC `sys` 携带当前 AppService 会话。节点须逐次验签并检查实例、启动代次与授权。SDK 只连接加载器指定的本机或 Worker 网关地址，拒绝重定向。每次请求超时为 30 秒。协议约定如下。

| 方法 | 参数 | 成功结果 |
| --- | --- | --- |
| `rdb.open` | `{ name, partition?, create?, copyId?, taskId? }`，后两项仅由升级上下文同时传入 | `{ handle, backend, version, partition }` |
| `upgrade.status` | `{}` | `RdbUpgradeStatus` 或 `null` |
| `upgrade.ready`、`upgrade.progress`、`upgrade.release`、`upgrade.fail` | 各含 `taskId`，后三项分别加 `progress`、`copyIds`、`error` | 更新后的 `RdbUpgradeStatus` |
| `upgrade.drained` | `{ taskId }` | `null` |
| `rdb.begin` | `{ handle }` | `{ txId }` |
| `rdb.query` | `{ handle, sql, params, txId? }` | `{ rows }` |
| `rdb.execute` | `{ handle, sql, params, txId? }` | `{ rowsAffected }` |
| `rdb.commit`、`rdb.rollback` | `{ handle, txId }` | `null` |
| `rdb.close` | `{ handle }` | `null` |

`handle` 和 `txId` 为不透明字符串。参数和返回列中的 i64 编为 `{"type":"i64","value":"9223372036854775807"}`，字节编为 `{"type":"bytes","value":"AP8="}`。其余值直接用 JSON 表示。错误按 kRPC 的 `code` 和 `data.retryable` 传递。节点负责 SQL 授权、连接回收和事务超时。

## 使用 Named Data Network

### 关联已有 CYFS 订单

在直接连接并支持 `ws.get_info.order_version === 1` 的工作区中，创建独立的 `buckyos.order@1` 来源表。
把 `title_field_id` 设为 `title`，以 `orderSourceFields(target.entity_id)` 生成字段。读取来源表需要独立授权。

```ts
import { orderToSourceRecord, readOrderSource } from 'buckyos'

const target = { entity_id: 'reservations', record_id: 'row-a' }
const preview = orderToSourceRecord({
    site: 'example.com', order_id: 'J-1234', placed_on: '2026-01-01', status: 'placed',
    items: [{ name: 'Sample', quantity: 1 }],
    total: { currency: 'CNY', amount: 848000 },
}, { target, history: [], accounting: true })

const original = readOrderSource(preview.values)
```

首次绑定时 `history` 为空数组，换版时传入该目标全部来源记录的 `values`。预览使用
`ndn.orderObjectFromJsonChecked` 验证原件并计算版本号，使用 `ndn.recordKey` 判断商家订单身份。
`duplicate` 为真时跳过写入。检查 `changes` 和 `review`，由用户确认拟共享的标题、总额和币种。
仅开启记账且原单提供 `total` 时返回精确十进制字符串 `paid` 和 `currency`，示例金额为 `8480.00`。
原件引用的文件应先上传或取得读取权，私有目录与原单分别授权。

将 `preview.values` 通过 `table.insert_records` 追加到受限来源表，在同一个提交中按版本检查更新用户确认的协作字段。
保留协作行 ID 和其他字段。提交后回读新来源记录并用 `readOrderSource` 复核。服务端拒绝历史版本重放和过期前驱。
原单未提供商家版本序号，首次见到的内容仍需用户核对。

### 底层存储

- NamedDataNetwork(CYFS)是一个协议，虽然复杂，但是绝对应该支持多种语言实现
- 本地的高效IO的核心是：无Daemon进程的直接读写
    - Named Cache永远有需求
    - Named Store 一旦分布式化，就肯定会daemon service

## 使用kevent/kmsgqueue

### 多个窗口或设备编辑同一份数据

数据放在自己的对象桶里时，用 `watchKeys` 知道该重新读了，用 `commit` 避免覆盖别人的修改，也避免把别处已删除的内容写回来：

```ts
const client = buckyos.getBucketClient()
const seen = await client.keyState(bucketId, key)              // { state, epoch, checkpoint, binding? }
const op = seen.state === 'live'
  ? { intent: 'replace' as const, checkpoint: seen.checkpoint, key, obj_id }
  : { intent: 'create_first' as const, checkpoint: seen.checkpoint, key, obj_id }
await client.commit(bucketId, [op])                            // 1 到 100 个 key，要么全部写入，要么都不写

const watch = client.watchKeys(bucketId, [key], async keys => { /* 重新读这些 key，与手上的比较 */ })
// 页面关闭时：watch.close()
```

- `state` 为 `deleted` 或 `unknown` 时先问用户，再分别用 `restore`、`initialize`。
- `commit` 报 `precondition_failed` 表示别处改过，重新 `keyState` 再决定。`epoch` 变了说明桶被重建或从备份恢复，停止自动合并。
- 提醒不带内容，可能丢失、重复或合并，也包括自己的修改；`watchKeys` 会定时让你全部复查一次。一次最多 100 个确切的 key。
- 只用于用户自己的 `documents`、`app_data`、`collected` 桶。旧版 Zone 上 `keyState` 和 `commit` 以 `unsupported` 拒绝，不会变成无条件写入；`watchKeys` 退回定时检查。

## 外部调用与 Zone 选择（v1）

```ts
import { buildJumpUrl, formatInvokeUrl, invokeToJump, zoneUrlToInvoke } from 'buckyos/invoke'

const targetHost = 'alice.web3.buckyos.ai'
const client = formatInvokeUrl('app.open', { app: 'settings', path: '/privacy' }, targetHost)
const fallback = buildJumpUrl('app.open', { app: 'settings', path: '/privacy' }, { targetHost })
const save = buildJumpUrl('file.saveas', { url: 'https://cdn.example.com/a.mp4' }, { targetHost })
const install = buildJumpUrl('app.install', { identifier: 'notes', zone: targetHost })
const share = invokeToJump(zoneUrlToInvoke('https://share.alice.web3.buckyos.ai/s/Ab_9'))
const fixed = zoneUrlToInvoke('https://alice.web3.buckyos.ai/sysdlg/app_installer?identifier=notes')
const reset = formatInvokeUrl('owner.reset', {}, targetHost)
```

```html
<a href="buckyos://app.open?v=1&amp;zone=alice.web3.buckyos.ai&amp;app=settings&amp;path=%2Fprivacy">直接打开客户端</a>
<a href="https://jump.alice.web3.buckyos.ai/go/app.open#v=1&amp;app=settings&amp;path=%2Fprivacy">优先客户端，也可在浏览器打开</a>
<a href="https://jump.buckyos.org/go/file.saveas#v=1&amp;url=https%3A%2F%2Fcdn.example.com%2Fa.mp4">选择 Zone 保存文件</a>
```

`targetHost` 绑定目标，无效即抛错。`params.zone` 仅为公共选择页的候选。仅目标未知时使用 `options.jumpBase`。已知目标的意图转为绑定的 `dialog.open`，可由 Zone 配置选择处理页。指定对话框 URL 则固定为 `direct=1`。链接只打开确认页。分享与密码帮助不能走公共入口，签名尚未开放。完整规则见[协议登记表](../BuckyOSApp/doc/BuckyOS外部调用协议设计.md)。
