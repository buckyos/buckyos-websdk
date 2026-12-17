# buckyos-tool 的身份确定

本文回答一个问题：`buckyos` 这条命令在运行时，到底是"谁"在说话。

阅读前置：[`从开发者视角理解BuckyOS的分布式权限系统.md`](./从开发者视角理解BuckyOS的分布式权限系统.md)，
特别是 §6（调用语义和目标语义必须分开）、§9（owner / root / sudo）、§10.2（CLI / Agent 工具）、§11.3（Gateway 只看得到 appID）。

文中的行号对应 `buckyos-websdk` 当前实现，路径相对于 `buckyos-websdk/`。

---

## 0. 一句话结论

每次执行 buckyos-tool 都要同时确定三件事，它们互相正交、不能互相推导：

| 维度 | 含义 | 取值规则 | 现有实现 |
|---|---|---|---|
| **appid** | 以什么应用身份说话，Gateway 与 RBAC 真正看得到的主体 | 私钥登录是 `buckycli`，密码登录是 `control-panel`；外部注入 token 时由 token 自带 | `cli/core/auth.ts` 的 `KEY_LOGIN_TARGET`、`PASSWORD_LOGIN_TARGET` |
| **认证主体（actor）** | 谁签的名、谁的私钥/密码被验证 | 按 P0 → P3 四级优先级解析 | `cli/core/auth.ts:165` |
| **业务主体（subject / target）** | 这次操作落在谁名下 | 由命令语义决定，**不等于**认证主体 | 见 §6 |

一句话：**appid 由登录方式定，actor 按优先级找，subject 按命令语义定。**
把三者混成一个"当前用户"，是这套系统里最常见的错误来源。

---

## 1. 身份解析的四级优先级

```
P0  命令行 / 环境显式指定        --session-token | --session-token-file | --identity | env
P1  本地身份                   先扫描常规运维目录 ~/.buckyos；开发模式开启后才扫描 ~/.buckycli
P2  本机设备密钥                 $BUCKYOS_ROOT 下按身份管理协议保存的 device key
P3  verify-hub LoginByPassword   默认用户 = zone-owner
```

命中即停，不向下回退（唯一例外见 §8 的候选轮换）。总览：

| 级别 | 来源 | `authentication` | 产物 | 可自动续期 | 交互 | 现状 |
|---|---|---|---|---|---|---|
| P0.1 | `--session-token` / `BUCKYOS_APPCLIENT_SESSION_TOKEN` | `session-token` / `environment` | 现成 token | 否 | 无 | ✅ 已实现 |
| P0.2 | `--session-token-file` | `session-token-file` | 现成 token | 否（`reconnect` 时重读文件） | 无 | ✅ 已实现 |
| P0.3 | `--identity <用户名或 DID>` | `identity` | 本地签 JWT → `login_by_jwt` | 是 | 无 | ✅ 先查 `~/.buckyos`；仅查 `~/.buckycli` 时受开发模式门控（§3） |
| P1.1 | `~/.buckyos` 中的常规运维身份 | `identity` | 同上 | 是 | 无 | ✅ 始终可扫描，不依赖开发模式 |
| P1.2 | `~/.buckycli` 中的开发者身份 | `identity` | 同上 | 是 | 无 | ✅ 已实现目标系统开发模式门控（§3） |
| P2 | 本机 device key | `identity` | 同上，target 为 system | 是 | 需 `--yes` 或交互确认 | ⚠️ 仅 system 发行版（§4） |
| P3 | `login_by_password` | `password` | verify-hub 签发的控制面板会话 | 是，但需重新输密码 | 必须交互 | ⚠️ 无 zone-owner 默认值（§5） |

“可自动续期”说的是 Tool 自己再登录一次，不是服务端刷新。Tool 不保存 refresh token，见 §8。

---

## 2. P0：命令行与环境显式指定

### 2.1 直接给 session-token

`--session-token` 与 `BUCKYOS_APPCLIENT_SESSION_TOKEN` 在配置层就合并（`cli/core/config.ts:248`），
在认证层是第一个被检查的分支（`cli/core/auth.ts:166`）。`--session-token-file` 次之（`cli/core/auth.ts:173`）。

三条重要性质：

1. **Tool 不解释、不改写 token，只解析 claims。**`sub`/`userid` 决定 principal，`appid`/`aud` 决定 appId
   （`cli/core/auth.ts:423-424`）。所以外部注入的 token 其 appid 可能**不是** `buckycli`，
   此时 `auth whoami` 必须如实显示，不得伪装成 `buckycli`。
2. **不可续期**（`renewable = false`）。过期后 `ensureValid()` 直接抛 `SESSION_EXPIRED`
   （`cli/core/auth.ts:119-125`），不会退回 P1/P2 悄悄换一个身份继续跑。这是刻意的：
   调用方给了 token 就是明确表达了"用这个身份"，静默降级会让审计链断掉。
3. **文件形式在显式 `reconnect()` 时重读**，因此 REPL 里外部续签的 token 能被接住，
   而单条命令不会中途换 token。

### 2.2 指定用户名或 DID

`--identity` 接受两种写法：DID（`did:` 前缀）或用户名。DID 会经 `DID.toFilename()` 直接定位目录，
用户名则遍历候选根目录、按 `did.json` 的 `id` 或 `name` 匹配（`cli/core/identity.ts:368`、`cli/core/identity.ts:400`）。

**显式指定只试一次，失败就报错，绝不回退到其它候选**（`cli/core/auth.ts:202-207`、`cli/core/auth.ts:265-280`）。
这条由 `cli/tests/auth_test.ts:274` 固化。原因同上：显式即意图。

`did.json` 的 `id` 用来选身份，`name` 是它在 Zone 里的账号，登录断言写 `iss = sub = name`。用户身份缺 `name` 时
返回 `IDENTITY_NAME_MISSING`，不拿 DID 顶替；自动扫描遇到时跳过，原因记为 `name-missing`。

`--identity` 只是选择身份，不是自定义身份根。Tool 先在常规运维目录 `~/.buckyos`
中定位；如果未找到，才读取目标系统的开发模式配置。只有严格验证为开启时，才会访问
`~/.buckycli` 定位开发者私钥。因此显式给出 DID 或用户名也不能绕过 `~/.buckycli`
的门控；但 `~/.buckyos` 身份不依赖该配置。

### 2.3 sudo：两个必须分开处理的含义

"注意处理 sudo"在这里有两层意思，二者都要处理，且**互不等价**。

#### (a) BuckyOS 内的提权 sudo

没有 `--sudo` 开关。是否需要提权由服务端说了算，Tool 只在被拒绝时确认一次：

- **私钥登录不需要 sudo。** 私钥已经证明是本人，会话又只有 180 秒。登录断言固定写 `sudo: false`，自签
  `sudo: true` 换不来任何权限。服务端在安装等操作上承认“私钥登录的命令行”，管理员资格仍按账号查。
- **密码登录按次确认。** `app` 命令收到 `[install:sudo_required]` 后，隐藏输入同一用户的密码，用
  `sudo_by_password` 换一张 180 秒的控制面板 sudo token，把**同一个请求**（方法、参数、幂等键、trace、剩余时间）
  重发一次。上传、预检和操作确认都不重做。
- **只重试一次。** 再次被拒、密码错误、超时、取消，以及 `password_required`、`policy_not_allowed`、
  `admin_required`、`session_not_allowed` 都直接返回，不再要密码，也不换身份。
- **sudo token 用完即弃**，不进 `#session`，不进共享的 RPC 客户端。后续轮询、清理和 `--cli` 里的下一条命令
  用的还是普通会话。它在到期前仍是有效的 bearer token，服务端不保证只能用一次。
- **不能交互就不提权**：`--non-interactive`、没有终端、外部注入的 token、设备身份都保留 `SUDO_REQUIRED`。
  `--yes` 只跳过操作确认，不代替密码。

`--cli` 运行时，命令里的提问和密码输入都走会话的行编辑器：密码不回显，答案不进历史，也不会被当成下一条命令。

#### `auth whoami` 和 `auth session-status`

两条命令都显示 `principal`、`principal_kind`、`appid`、`target_kind`、`app_instance_id`、`auth_method`、`sudo`、
`authentication`、`expires_at`。`auth_method` 是服务端记录的登录方式，`authentication` 是凭证从哪来。输出只解析本地
token 的声明，凭证是否还有效要用一次真实请求判断。任何输出都不含 token、断言、密码或私钥。

#### (b) 操作系统的 sudo

`sudo buckyos ...` 通常会把 `HOME` 改成 `/root`，于是：

- P1 的常规运维身份根和开发者身份根会分别漂移到 `/root/.buckyos` 和 `/root/.buckycli`；
- 结果是**同一条命令在 sudo 前后用的是完全不同的身份**，而输出里看不出差别。

反过来，`sudo -E` 可能把调用者的 `HOME` 或 `BUCKYOS_APPCLIENT_SESSION_TOKEN` 带进 root 环境，
使 root 进程读到普通用户的身份或 token。

规则：

1. `SUDO_USER` / `SUDO_UID` 目前**不在环境白名单里**（`cli/core/config.ts:62-74`），需要加入，
   否则 Tool 根本无法察觉自己跑在 sudo 下。
2. 检测到 `SUDO_USER` 且用户没有显式给 `--identity` / `--session-token` 时：
   **不要**静默改用 `SUDO_USER` 的 home 去扫描身份。悄悄读另一个用户的私钥是危险行为。
   正确做法是照常在当前 `HOME` 下解析；若候选为 0，则在错误信息里点明
   "当前运行在 sudo 下，身份候选来自 `/root/.buckyos` 和 `/root/.buckycli`；
   如需使用 `<SUDO_USER>` 的开发者身份，请退出 sudo 后以该用户运行"。
3. 文档中必须写明：**OS root ≠ zone sudo**。`sudo buckyos` 不会让你在 BuckyOS 里获得任何额外权限，
   它只会换掉你的本地身份来源。

---

## 3. P1：本地常规运维身份与开发者身份

`~/.buckyos` 和 `~/.buckycli` 有不同语义：前者是常规运维身份目录，后者是开发者身份目录。
开发模式只决定是否能扫描后者，不能禁用常规运维身份。

### 3.1 目标系统的开发模式是硬门控

BuckyOS 已将 Zone 级开发模式保存在 System Config 的
`system/buckyos_dev_config` 中，并由 Control Panel 的公开读接口
`system.dev_mode.get` 返回。Tool 在解析 Zone / endpoint 后、访问 `~/.buckycli` 中任何开发者身份文件前，
会向 `<endpoint>/kapi/control-panel` 发起这个无 session-token 请求。这样不会形成“先用开发者
身份登录，才能判断是否允许开发者身份”的循环依赖。

返回值必须严格符合 `BuckyOSDevConfig` v1：

```json
{
  "schema_version": 1,
  "enabled": true,
  "enabled_at": 1800000000,
  "enabled_by": "alice"
}
```

Tool 不只检查 `enabled`：它还会验证 schema version、字段集以及
`enabled_at` / `enabled_by` 的成对约束。只有严格验证通过的 `enabled: true` 才算开启：

| 目标系统状态 | `~/.buckycli` 行为 |
|---|---|
| 开发模式明确为开 | 允许扫描开发者身份目录 |
| 开发模式为关 | 不列举、不读取、不尝试任何本地开发者身份 |
| 配置缺失、无法获取或无法验证 | **按关闭处理**（fail closed） |

无论上表是哪种状态，`~/.buckyos` 中的常规运维身份都可以扫描、登录和续期。
如果它已成功登录，Tool 不会为了身份确定而额外请求 dev config。

这个开关不得由 Tool 本地 profile、命令行参数或环境变量覆盖。切换 Zone / endpoint 后必须重新读取，
不得把一个开发系统的结果沿用到另一个目标。`--identity`、本地配置的默认身份以及自定义路径
都不能绕过该门控。

显式 `--identity` 未在 `~/.buckyos` 找到，且开发模式关闭时，返回 `DEVELOPER_IDENTITY_DISABLED`；
配置请求失败或返回值无法验证时返回 `DEVELOPER_MODE_UNAVAILABLE`。
自动候选扫描在这两种情况下都只跳过 `~/.buckycli`，不影响 `~/.buckyos`。

开发模式关闭时，Tool 在常规运维身份之后跳过开发者身份，再按语义进入 P2 或 P3；显式注入的 session-token（P0.1 / P0.2）
不属于“扫描开发者身份”，仍按显式意图处理。这条边界用于防止本机保存的高权限开发者身份
在连向生产或其他非开发系统时被自动选中，从而造成误操作。

### 3.2 两个固定目录，两种身份语义

本地身份只从下面两个固定根目录只读加载：

1. `~/.buckyos`：常规运维身份，始终可扫描；
2. `~/.buckycli`：开发者身份，仅目标系统开发模式明确开启时可扫描。

不允许从 Tool 自身的配置目录、任意环境变量路径或命令行指定的额外 root 中扫描本地身份。
`~/.buckycli` 在开关关闭时即使文件存在也不得列举或读取。

每个根目录内的材料布局遵循
[`buckyos-base/doc/did-identity-certificate-manager.md`](../../buckyos-base/doc/did-identity-certificate-manager.md) §6：

```text
<root>/local/identity/<DID.toFilename()>/did.json
<root>/security/<DID.toFilename()>/authentication.private.pem
```

- 私钥 usage 固定为 `authentication`，Ed25519 PKCS8 PEM。
- 只存在 `authentication.keyref.json` 而无私钥本体时，该候选被跳过并记为
  `key-reference-unsupported`（`cli/core/identity.ts:352-364`）——当前运行时不支持外部签名器。
- 私钥内容、token 内容在任何输出与错误信息里都不出现。

### 3.3 候选扫描顺序

没有显式身份时，按以下**冻结顺序**扫描；各根目录内按目录名排序，
最多取 8 个可用候选（当前上限定义于 `cli/core/identity.ts:34`）：

```text
~/.buckyos  →  [仅开发模式开启] ~/.buckycli
```

显式 `--identity` 也只能在这两个根目录中定位：查 `~/.buckyos` 时不受开发模式门控，
查 `~/.buckycli` 前必须通过门控。
`$BUCKYOS_ROOT` 下的设备密钥属于 P2，不是第三个开发者身份目录。

`principalKind` 的判据目前是“`did.json` 里有没有 `device_type` 字段”（`cli/core/identity.ts:340`）。
这个判据偏脆弱：它依赖文档里一个可选字段的存在性，而不是 DID 在 zone 内的实际角色。
建议后续改为由 `did.json` 显式声明主体类型，或由 DID 方法 + zone 拓扑判定。

---

## 4. P2：本机设备密钥

OOD 上没有开发者密钥时，用设备自己的密钥登录。

### 4.1 触发条件很窄，而且是刻意的

`applyImplicitDeviceIdentity` 只在 `sessionToken`、`sessionTokenFile`、`identity`、`zone`、`endpoint`
**全部为空**时才生效（`cli/core/identity.ts:58-68`）。只要用户表达了任何连接或身份意图，就不再隐式使用设备身份。

生效后它会一次性钉死四件事（`cli/core/identity.ts:70-86`）：

```
identity      = <device did>
zone          = <node_identity.json 的 zone_did>
endpoint      = http://127.0.0.1:3180     # 本机 node-gateway
protocol      = http://
identity/security root = $BUCKYOS_ROOT/local/identity | $BUCKYOS_ROOT/security
```

`endpoint` 钉到本机 gateway 是关键：设备密钥只用于**本机**，不应该拿着它去连别的 zone。

### 4.2 只在 system 发行版可用

developer 发行版的环境白名单把 `BUCKYOS_ROOT` 剔除了（`cli/runtime/host.ts:233-234`），
因此 `readCurrentDeviceIdentity` 的第一道守卫直接返回 `undefined`（`cli/core/identity.ts:90-96`），
本地身份根也永远不会包含 `$BUCKYOS_ROOT`（`cli/core/identity.ts:143-173`）。

即：**`npx buckyos` 永远不会去读 `/opt/buckyos` 下的设备密钥**。这条边界应当保持。

### 4.3 必须确认

使用设备身份需要交互确认或 `--yes`；`--non-interactive` 且无 `--yes` 时以
`CONFIRMATION_REQUIRED` 失败（`cli/core/app.ts:408-429`）。
设备密钥是本机权限最高的材料之一，默认不该被脚本无声使用。

### 4.4 target 与用户私钥相同，主体不同

设备身份登录时 target 为 `{ kind: 'system', service_id: 'buckycli' }`，
和用户私钥登录的 target 相同。两者靠 token 里的 `principal_kind`（`device` / `user`）区分，服务端给的权限也不同：
设备会话仍是可刷新的 token pair，但不能安装包；预检会返回 `session_not_allowed`，提交被拒绝，也没有密码可以提权。

---

## 5. P3：LoginByPassword 兜底

本地什么密钥都没有时，向 verify-hub 用密码换一张 session-token。

### 5.1 现状

只在"候选扫描结果为 0 且允许交互"时触发（`cli/core/auth.ts:234-262`）。
用户名来自 `--identity`（非 `did:` 前缀时）或现场询问；密码经
`hashPassword(username, password, nonce)`（`src/account.ts:93`）处理后连同 `login_nonce` 发送。
target 是 `{ kind: 'system', service_id: 'control-panel' }`，也就是一张普通的控制面板会话：`sudo = false`，
能做这个用户在控制面板里能做的事。需要 sudo 的操作见 §2.3(a)。

### 5.2 缺口：没有 zone-owner 默认值

思路要求"默认用户为 zone-owner"，当前实现没有 zone-owner 的概念——只会空着提示符问用户名。

zone owner 的用户名可以推出来：`node_identity.json`（`buckyos.node_identity.v2`）里有 `owner_did`，
用户名即 `DID.fromStr(owner_did).id`。这个算法在 `src/provision.ts:720` 已经在用。
但 `readCurrentDeviceIdentity` 目前只读了 `device_did` / `device_name` / `zone_did`
（`cli/core/identity.ts:119-123`），没有取 `owner_did`。

建议的默认用户名解析顺序：

1. `--identity` 给出的用户名（显式优先）；
2. `node_identity.json` 的 `owner_did` → `DID.id`（需先在 `readCurrentDeviceIdentity` 中补读该字段）；
3. 已解析的 zone DID document 中的 owner；
4. 都拿不到时才空着问。

无论走到哪一步，**默认值只作为提示符的预填值，回车即接受**，不静默替用户决定身份。
另外注意：developer 发行版读不到 `node_identity.json`，第 2 步在那里必然落空，只能靠第 3、4 步。

### 5.3 P3 不适合非交互批处理

P3 产物 `renewable = true`，但它的"续期"方式是**再问一次密码**
（`cli/core/auth.ts:254` 的 `'Password (reconnect): '`）。
长任务跑到一半 token 过期会阻塞在密码提示上。所以：

- 批处理场景应当用 P0（外部注入 token）或 P1/P2（本地私钥，可无交互重签）；
- 显式 `--policy` 和 `aiws library install` 只接受管理员私钥登录，密码会话加 sudo 也不行；
- `--non-interactive` 下走到 P3 应直接以 `AUTH_REQUIRED` 失败，这一点现状已经正确
  （`cli/core/auth.ts:234-243`）。

---

## 6. 身份 ≠ 业务所需的 session-token

这是整篇文档最容易被跳过、也最容易出事的一节。

### 6.1 典型场景

在 OOD 上用设备密钥执行 `buckyos app install`：

- 认证主体是设备：`sub = ood1`，target = `system:buckycli`；
- 但**应用必须安装在某个用户名下**：`app fetch` / `app install` 的计划里 `owner_user_id` 是必填字段
  （`cli/modules/app.ts:1121`、`cli/modules/app.ts:1155`），而命令行上它是可选项
  （`cli/modules/app.ts:1587-1592`），不传时交由服务端按调用者推断。

调用者是设备，服务端推不出用户——要么失败，要么落到一个错误的 owner 上。

### 6.2 两条规则

**规则一：凡是"资源归属于某用户"的命令，业务主体必须显式，不依赖服务端从 `sub` 猜。**

这正是权限文档 §6.1 说的"什么时候必须把 userID / appID 明确写在参数里"。
Tool 侧的做法应当是：当认证主体是设备（`principalKind === 'device'`）而命令需要 owner 时，
若用户未给 `--owner`，直接以明确的错误要求补齐，而不是发一个语义残缺的请求出去。

**规则二：用设备密钥为用户业务构造 token，是一次显式的主体切换。**

设备密钥可以签发 `sub = <user>` 的 session-token：

```
appid  = buckycli
iss    = <device did>          # 谁签的
sub    = <user>                # 业务主体
userid = <user>
target = 待定                  # 用户的 system:buckycli 只发给用户本人的私钥
```

信任来源是设备文档里的 owner 关系（`node_identity.json` 的 `owner_did` / `owner_public_key`），
由 verify-hub 校验"该设备是否有权代表该用户"——不是设备自称就算数。

### 6.3 Tool 内部需要区分两个字段

当前 `ResolvedPrincipal` 只有一个 `id`（`cli/core/auth.ts`），把 actor 和 subject 压成了一个值。
建议拆成：

| 字段 | 含义 | 来源 |
|---|---|---|
| `actor` | 认证主体，谁签的名 | 身份解析结果（P0–P3） |
| `subject` | 业务主体，`sub` claim | 可能 = actor，也可能是被代表的用户 |
| `appId` | 私钥登录为 `buckycli`，密码登录为 `control-panel`，外部 token 自带 | token claims |

`auth whoami` 应当同时输出三者。今天只输出一个 `principal`，
在"设备代表用户"的场景里会给出误导性的答案。

### 6.4 场景速查

| 场景 | actor | 需要的 subject | target | 现状 |
|---|---|---|---|---|
| 开发者查询自己的数据 | user | 同 actor | 私钥 `system:buckycli`，密码 `system:control-panel` | ✅ |
| 管理员安装应用 | user | 同 actor | 私钥 `system:buckycli`；密码 `system:control-panel`，提交时再确认一次密码 | ✅ |
| OOD 上做设备级运维（`system status` 等） | device | 设备自身 | `system:buckycli` | ✅ |
| OOD 上把应用装到用户名下 | device | `<user>`，与 actor 不同 | 待定 | ❌ 未实现（§6.2 规则二）；改用 `--identity <user>` 或密码登录 |
| CI 用注入 token 操作 | token 签发方 | token 的 `sub` | token 自带 | ✅ |

---

## 7. 私钥登录的 appid 是 `buckycli`

`LOGIN_APP_ID = 'buckycli'`（`cli/core/auth.ts`），继承自 Rust 时代的 buckycli，是一个全权限工具 appid。
它是系统目标 `system:buckycli`，不是安装在用户名下的 App：Zone 里没有、也不需要 `users/<user>/apps/buckycli/spec`。
密码登录没有这个身份，用的是 `control-panel`。

几点必须说清楚：

- **appid 是被鉴权的主体，不能由被鉴权方自选。** 所以**不提供** `--appid` 覆盖。
  要收窄某类工具的权限，正确做法是发一个新的 appid 并在 RBAC 里配置，而不是加一个 flag 让调用方自报家门。
- Gateway 侧通常只看得到 appid（权限文档 §11.3），因此 **`buckycli` 在 RBAC 里的条目就是 Tool 的能力上限**。
  排查"命令被拒"时，先确认是 Gateway 按 appid 拒的，还是服务内部按 `sub` + 资源路径拒的。
- 权限文档 §10.2 提出的"方向 A（共享 Agent appid）vs 方向 B（工具独立 appid）"在这里是悬而未决的：
  当前所有 Agent 工具共用 `buckycli`，权限边界偏宽。这是已知的设计债，不是本文能单方面收敛的。
- 外部注入的 token，appid 由签发方决定，Tool 只读不改。

---

## 8. 会话生命周期与候选轮换

| 来源 | `renewable` | 续期方式 | 交互 |
|---|---|---|---|
| P0.1 / env | false | 无，过期即 `SESSION_EXPIRED` | — |
| P0.2 文件 | false | 仅显式 `reconnect()` 时重读文件 | — |
| P0.3 / P1 / P2 | true | 缓存 `#acceptedIdentity`，用同一把私钥重签 JWT 再登录（`renewal` 显示 `new-assertion`） | 无 |
| P3 密码 | true | 重新提示输入密码（`renewal` 显示 `ask-password`） | 有 |

`renewable` 只表示 Tool 能再登录一次。用户私钥会话的 `refresh_token` 是空串，服务端没有可刷新的会话；其余登录返回的
refresh token，Tool 也不保存、不使用。

只有来自 `~/.buckycli` 的开发者身份在自动续期前会重新读取当前目标系统配置。
如果开关已关闭、无法获取或无法验证，Tool 会清除缓存的开发者身份并终止续期。
来自 `~/.buckyos` 的常规运维身份以及本机设备身份都不受该门控影响。

登录 JWT 的 TTL 是用户 60 秒、设备 600 秒，每次登录都用新的 `jti`。它只是**登录凭据**，不是会话 token；
会话 token 的有效期由 verify-hub 决定，用户私钥会话固定 180 秒。Tool 在 `exp - 15s` 时重新登录，重签失败就终止，
不会改用别的账号或设备。

180 秒比一次大文件上传短，所以模块不能取一次 token 用到底：每个请求都从 `ensureValid()` 取当时的 token
（`stagePikg` 逐块取，`share` 逐次取）。交给子进程或流式连接的 token（`obj call`、`executor`）不会更新，过期后由对方报错。

**候选轮换的边界**：只在会话建立阶段发生，且只对 `IDENTITY_KIND_NOT_ACCEPTED` 与
`AUTHENTICATION_REJECTED` 两种错误轮换（`cli/core/auth.ts:283-300`、`cli/core/identity.ts:35-38`）。
超时、网络错误、能力不匹配、RBAC 拒绝一律不轮换，直接抛出。

这条边界很重要：**对 RBAC 拒绝轮换身份重试，等价于拿着一串密钥挨个试权限。**
被拒的原因是权限不够，不是身份选错了。

---

## 9. 完整解析流程

```text
resolve(argv, env, host):
  cfg = resolveConfig(argv, env)                              # 先确定 Zone / endpoint

  # ---------- P0 ----------
  if cfg.sessionToken:      return external(cfg.sessionToken)        # auth.ts:166
  if cfg.sessionTokenFile:  return external(read(file))              # auth.ts:173
  if env.BUCKYOS_APPCLIENT_SESSION_TOKEN: return external(...)       # auth.ts:192

  if cfg.identity:                                                    # P0.3
      material = tryResolveIdentityMaterial(cfg.identity, roots = [~/.buckyos])
      if material is None:
          # 公开读取 system.dev_mode.get；只有严格验证通过的 enabled: true 才算开启
          devMode = readTargetDevelopmentMode(cfg.zone, cfg.endpoint)
          if devMode == disabled: raise DEVELOPER_IDENTITY_DISABLED
          if devMode == unavailable: raise DEVELOPER_MODE_UNAVAILABLE
          material = resolveIdentityMaterial(cfg.identity, roots = [~/.buckycli])
      return loginByJwt(sign(material), targetOf(material))

  # ---------- P1.1：常规运维身份 ----------
  for candidate in scanIdentityCandidates([~/.buckyos]):
      try:    return loginByJwt(sign(candidate), targetOf(candidate))
      except IDENTITY_KIND_NOT_ACCEPTED | AUTHENTICATION_REJECTED: continue
      except *: raise                                     # 其它错误不轮换

  # ---------- P1.2：开发者身份，严格门控 ----------
  if readTargetDevelopmentMode(cfg.zone, cfg.endpoint) == true:
      for candidate in scanIdentityCandidates([~/.buckycli], 总候选上限 = 8):
          try:    return loginByJwt(sign(candidate), targetOf(candidate))
          except IDENTITY_KIND_NOT_ACCEPTED | AUTHENTICATION_REJECTED: continue
          except *: raise
  if 有过尝试: raise IDENTITY_CANDIDATES_REJECTED

  # ---------- P2：本机设备身份，不属于开发者目录 ----------
  if 命令需要会话 and canApplyImplicitDeviceIdentity(cfg, env):
      device = readCurrentDeviceIdentity($BUCKYOS_ROOT)
      确认设备身份或 --yes
      return loginByJwt(sign(device), system:buckycli)

  # ---------- P3 ----------
  if cfg.nonInteractive: raise AUTH_REQUIRED                         # auth.ts:235
  username = cfg.identity | zoneOwner() | prompt()      # zoneOwner() 待实现，见 §5.2
  return loginByPassword(username, prompt_password(), system:control-panel)

# targetOf(material) 恒为 system:buckycli，用户和设备都一样；sign() 的有效期是用户 60 秒、设备 600 秒

# 与身份解析正交：
#   sudo      → 见 §2.3(a)，密码会话被拒绝时确认一次、重发一次，不进会话缓存
#   subject   → 见 §6，由命令语义决定，不由 actor 推导
```

---

## 10. 现状与本文设计的差距

| # | 差距 | 现状 | 位置 |
|---|---|---|---|
| 1 | 只有 `app` 命令会在被拒时确认密码 | `ext-tools`、`agent`、`skill` 在密码会话里直接返回 `SUDO_REQUIRED`，要用私钥登录 | `cli/modules/app.ts` 的 `callWithSudo` |
| 2 | 未处理操作系统 sudo | `SUDO_USER` / `SUDO_UID` 不在环境白名单，Tool 察觉不到身份来源漂移 | `cli/core/config.ts:62-74` |
| 5 | 无 zone-owner 默认用户名 | `readCurrentDeviceIdentity` 未读 `owner_did`；P3 空着问用户名 | `cli/core/identity.ts:119-123` |
| 6 | actor / subject 未分离 | `ResolvedPrincipal` 只有一个 `id`，`whoami` 只输出一个 principal | `cli/core/auth.ts:35-41`、`cli/modules/auth.ts:24` |
| 7 | 设备代表用户的 token 未实现 | 设备身份只能拿设备主体的 `system:buckycli`，无法为 `app install` 构造用户 sub | `cli/core/auth.ts` |
| 8 | `principalKind` 判据脆弱 | 靠 `did.json` 有无 `device_type` 字段判断 user/device | `cli/core/identity.ts:340` |
| 9 | 设备身份下 owner 未强制 | `--owner` 可选，缺省交服务端推断，设备调用时会推错 | `cli/modules/app.ts:1587-1592` |

开发模式门控与开发者身份目录收紧已完成。下一步建议处理 5 → 6 → 7 → 9
（把“谁在调用”和“落在谁名下”彻底分开），最后处理 2 → 1 → 8。

---

## 附录 A：verify-hub target 速查

| 认证方式 | RPC 与 target | 签发结果 |
|---|---|---|
| 用户私钥 | `login_by_jwt` → `{ kind: 'system', service_id: 'buckycli' }` | 180 秒 session，`auth_method = assertion`，`refresh_token` 为空串 |
| 用户密码 | `login_by_password` → `{ kind: 'system', service_id: 'control-panel' }` | 普通控制面板 token pair，`auth_method = password` |
| 密码二次确认 | `sudo_by_password` → `{ kind: 'system', service_id: 'control-panel' }` | 180 秒 `sudo = true` session，没有 refresh token |
| 设备私钥 | `login_by_jwt` → `{ kind: 'system', service_id: 'buckycli' }` | 设备的普通 token pair |
| device 代表 user（待实现） | 待定 | — |

## 附录 B：参与身份解析的环境变量

定义于 `cli/core/config.ts:62`，developer 发行版会剔除 `BUCKYOS_ROOT`（`cli/runtime/host.ts:233-234`）。

| 变量 | 作用 | 级别 |
|---|---|---|
| `BUCKYOS_APPCLIENT_SESSION_TOKEN` | 直接注入 session-token | P0 |
| `BUCKYOS_TOOL_IDENTITY` | 等价于 `--identity`；只有解析 `~/.buckycli` 时受目标系统开发模式门控 | P0.3 |
| `BUCKYOS_ROOT` | 推导当前设备身份的文档与私钥根；仅 system 发行版可见 | P2 |
| `HOME` / `USERPROFILE` | 用于推导常规运维根 `~/.buckyos` 和开发者根 `~/.buckycli` | P1 |
| `SUDO_USER` / `SUDO_UID` | **建议新增**，用于识别 OS sudo 下的身份来源漂移 | §2.3(b) |

P1 不接受任意身份根的环境变量覆盖。用于允许扫描 `~/.buckycli` 的信号只能来自目标系统的
BuckyOS 开发模式配置，不得新增本地环境变量作为替代开关。
