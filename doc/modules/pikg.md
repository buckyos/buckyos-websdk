# PIKG 命令与开发态元数据

> 当前权威：`pikg` CLI、`dapp_meta` 和受管理的 `dapp_dist`。本文描述现有实现；未来设计和旧验收清单不作为使用步骤。

PIKG 二进制容器、对象图与信任边界只在 [PIKG 格式规范](https://github.com/buckyos/buckyos/blob/main/design/pikg/format.md) 维护；普通 App 安装与升级只在 [App 模块](app.md) 维护；SDK/Tool 分发见 [distribution](../distribution.md)。其他资料与历史归档见 [PIKG 文档总览](https://github.com/buckyos/buckyos/blob/main/design/pikg/README.md)。

## 1. 本地打包流程

在已有 App 工程中构建代码、准备目录或本地 Docker image，然后执行：

```bash
npx buckyos --non-interactive pikg init . --name demo --owner did:bns:alice --kind static-web --source ./web/dist
npx buckyos pikg doctor ./dapp_meta
npx buckyos pikg build ./dapp_meta
npx buckyos pikg pack ./dapp_dist
npx buckyos pikg info ./dapp_dist/demo-0.1.0.pikg
```

需先在 App 工程安装 npm `buckyos`。`pikg` 不执行 npm/cargo/make、Docker build 或任意工程脚本，不拉取、登录或推送镜像，不安装 App，不发布。签名是单独的一步（`pikg sign`，§6.1）。path 型打包不要求运行中的 BuckyOS、Zone、session 或网络；首次执行 npx 时的 npm 下载不属于离线打包操作。

提交 `dapp_meta/`；`dapp_dist/` 是可重新生成的快照，不是第二种安装输入。重新 build 会替换本工程的旧快照和其中旧 PIKG，交付与回滚包应另外保存。

## 2. 命令表

| 命令 | 默认输入 | 访问级别 | 当前行为 |
| --- | --- | --- | --- |
| `pikg doctor [meta_dir] [--catalog <dir>]` | `./dapp_meta` | read | 诊断本机 Tool/SDK、策略、元数据、path source 与目标配置；扩展工具包还校验清单（不能提供标准层命令）与每个平台的 payload |
| `pikg init [project_dir]` | `.` | write | 只创建 `dapp_meta/app.json` 和 `pikg.json` |
| `pikg build [meta_dir] [--content-dir <dir> \| --content <cydir> --size <bytes>]` | `./dapp_meta` | write | 读取已构建的 source，生成完整受管理快照；模型 App 只生成 AppDoc、PackageMeta 和订阅条目，不打包（§10） |
| `pikg pack [dist_dir]` | `./dapp_dist` | write | 只消费快照，封装 PIKG 并回读验证 |
| `pikg info <pikg_path>` | 必填 | read | 离线验证容器、签名、AppDoc 和内容图，输出摘要 |
| `pikg sign <pikg_path> [--out <path>] [--key <pem> --did <did> \| --as-agent]` | 必填 | write | 验证后用身份的私钥签 AppDoc，写入 `APPDOC.jwt`；Agent 里用 `--as-agent` 由 Zone 用这个 Agent 的私钥签 |
| `pikg clean [meta_dir]` | `./dapp_meta` | destructive | 核对所有权后删除整个输出目录，包括已封装 PIKG |

七个命令均为 local/sync，不要求 session、不申请网络。`doctor` 会读取本机 profile/identity candidate 摘要，其余命令不依赖线上身份。实际参数与 JSON schema 可用 `buckyos command describe pikg <verb>` 查询。

### `doctor`

报告 `healthy` 与逐项 `checks`、Tool/SDK/协议版本、权限策略、分发清单、目标 profile 和 identity candidate 顺序。Agent 模板工程（`agent` 子包）多一项 `agent_package`：用本机 BuckyOS 的 Agent Loader（`$BUCKYOS_ROOT/bin/opendan/opendan check-package <dir>`，`BUCKYOS_ROOT` 缺省 `/opt/buckyos`）跑它启动时对 `agent.toml` 和 behaviors 的检查，source 是 `.tar.gz` 时先解到临时目录；问题列在 `errors` 里并让 `healthy` 为 `false`；本机没有 Loader 时记 `skipped`。它不登录、不连接 Zone、不执行 Docker inspect；目标兼容性为 `not-checked`。诊断成功不等于构建、签名或安装成功。

扩展工具包（`categories: ["ext_tools"]`）另有三类检查：`ext_tools_manifest`（清单与 App 名/版本、子包一一对应）、每个平台一条 `ext_tools_payload`（launcher 齐全且可执行、没有声明外的入口、smoke 脚本存在、只写自己的 `store/<id>`、`online/` 下只有清单声明过的在线项且它在该平台的 `overlay` 目录存在、不含构建机绝对路径、payload 里的清单副本与工程根一致）、`ext_tools_catalog`。最后一条要 `--catalog <dir>`（目录下每个子目录一份 `ext-manifest.json`，如 `publish/exttool`）才运行：`requires` 的包在不在，同名命令有没有 `conflicts`；不给时记 `skipped`，因为 `doctor` 不连 Zone。出错时 `healthy: false`，各项写在 `errors` 里；`pikg build` / `pack` / `info` 对 payload 做同一组检查并拒绝。

### `init`

选项为 `--name`、`--owner`、`--kind`、`--source`、`--version`、`--app-did` 和 `--composite`（只对 `aiws-controls`：骨架是一个 composite 控件，把真实 Block 排进具名 slot 的面板，而不是 declarative 控件），也接受全局 `--input` JSON；同一字段不能同时由 option 和 input 提供。工程目录必须已存在。`dapp_meta` 非空时拒绝覆盖，不提供 force/merge。

| kind | 生成的类别 | 初始子包 | source |
| --- | --- | --- | --- |
| `static-web` | `web` | `web` | 已构建目录或 `.tar.gz` |
| `script` | `dapp` | `script` | 已构建目录或 `.tar.gz` |
| `docker` | `dapp` | `amd64_docker_image` / `aarch64_docker_image` | 本地 Docker image name/tag/ID |
| `agent` | `agent` | `agent` | Agent 包目录；不存在时写骨架：`agent.toml`（一条 `msg.chat` 规则、`[session.ui] default_behavior = "chat"`）、`role.md`、`behaviors/chat.toml`、空的 `cmd_skills/`。`app.json` 带 Agent 模板必需的 `www` 端点（`inner_port` 4060） |
| `agent-skills` | `agent_skills` | `agent_skills` | skill 内容目录或 `.tar.gz`（布局见 §8）；目录不存在时写一份 `cmd_skills/<name>/SKILL.md` 骨架 |
| `aiws-controls` | `aiws` | `aiws` | AIWS bundle 目录（`aiws-manifest.json` + `controls/<dir>/`，可加 `templates/<id>/`）；不存在时写一个 declarative 控件骨架（`--composite` 时是 composite 控件） |
| `ext-tools` | `ext_tools` | `ext_tools_<os>_<arch>`，初始是本机平台 | 扩展包工程目录（`ext-manifest.json` + `payload/<platform>/{bin,smoke,store/<id>}`）；没有 `ext-manifest.json` 时写一个能打包的骨架 |
| `model` | `model` | `model`（`selector: {}`、`format: "dir"`） | 下载服务上权重所在的前缀（`http(s)://…`），写成 `source: {"type": "ndn", "base_url": …}`；`pikg.json` 里多一段待填的 `model`，见 §10 |

扩展工具包的格式见 [PIKG 格式 §5.1](https://github.com/buckyos/buckyos/blob/main/design/pikg/format.md)，包括在线项（清单的 `online` 与 `provides[].needs`：包只声明、节点装好以后从上游下载的东西；`ext_tools_manifest` 按同一套规则检查它，`url` 必须是 https）。在线项下载失败后的重试是 `buckyos ext-tools download <包> <在线项> [--node <节点>]`，状态在 `buckyos ext-tools status` 里每个包的 `nodes.<节点>.online` 下。`--name` 就是清单的 `id`。加平台：放好 `payload/<platform>/`，把平台写进 `ext-manifest.json` 的 `platforms`，在 `pikg.json` 加对应子包；工程根的 `ext-manifest.json` 是唯一来源，每个 payload 根上放一份相同的副本。

Agent 模板的骨架只有起步需要的几个文件；完整的 `agent.toml` 各节、其他 behavior、三类 skill、`goal_checks/` 和 `goal_jobs/` 照内置模板 [Jarvis](https://github.com/buckyos/buckyos/tree/main/src/apps/jarvis_agent/agent) 写，元数据参考 [Jarvis 的 dapp_meta](https://github.com/buckyos/buckyos/tree/main/src/apps/jarvis_agent/dapp_meta)。模板里的 skill 目录在 build 和 pack 时同样跑 `skill_lint`（§8）。

`name` 缺省从工程目录名规范化，version 缺省 `0.1.0`。Owner 必须能按当前实现推导 BNS App DID：`did:bns:<owner>` → `did:bns:<name>.<owner>`；`--app-did` 可覆盖生成 DID，但不绕过 Owner 的推导校验。包 namespace 使用 DID 派生的 AppId，不使用展示名。

只有可交互 TTY 才询问缺失字段；`--non-interactive` 下缺少必填值立即失败。path source 的相对路径以工程目录为基准，写入 manifest 时转换为相对 `dapp_meta`；尚未生成时只警告，build 时必须存在。Docker source 在 init 时必须已存在且可 inspect。

## 3. `dapp_meta/app.json`

这是开发态 schema，不是 AppDoc，不能用生成的 `APPDOC.json` 替代。完整最小示例：

```json
{
  "schema_version": 1,
  "did": "did:bns:demo.alice",
  "name": "demo",
  "version": "0.1.0",
  "owner": "did:bns:alice",
  "author": "did:bns:alice",
  "show_name": "Demo",
  "categories": ["web"],
  "permissions": [],
  "selector_type": "static",
  "service_config_tips": {}
}
```

| 字段 | 当前规则 |
| --- | --- |
| `schema_version` | 必填，固定 `1` |
| `did/name/version/owner/author/show_name/selector_type` | 必填非空字符串，身份/name/version 继续经过专用校验 |
| `categories` | 必填非空字符串数组；首项生成 AppDoc `app_type` |
| `permissions` | 缺省 `[]`；条目和授权语义见 [App 包配置](https://github.com/buckyos/buckyos/blob/main/design/sdk/app-package-config.md) |
| `content_handlers` | 可选；打包时校验，与 App permissions 一起处理 |
| `presentation` | 可选，原样进入 AppDoc；完整字段和图标示例见下文。 |
| `window` | 可选，窗口声明，原样进入 AppDoc（不补缺省值）；字段见下文。 |
| `service_config_tips` | 缺省 `{}`；端点、挂载、数据库等字段见 [App 包配置](https://github.com/buckyos/buckyos/blob/main/design/sdk/app-package-config.md) |

根对象严格拒绝未知字段。不得手工加入 `pkg_list/pkg_id/pkg_objid`、PackageMeta、payload size/digest、Object ID、签名、`deps` 或 `source_url`。这些派生内容由 build 构造。build 不改写两个开发输入文件。

单实例脚本应用在 `service_config_tips.rdb_upgrade` 中声明受管 SQLite 升级时，`build` 生成 AppDoc v2。未声明时仍生成 v1。升级声明与代码示例见 [脚本应用升级受管库](../../SDK.md#脚本应用升级受管库)。自定义数据库路径须避开分区根的 `.buckyos-rdb` 目录，各级路径也要避开 SQLite 预留的 `-wal`、`-shm`、`-journal` 后缀。

`presentation` 遵循现有 [AppPresentation](https://github.com/buckyos/buckyos/blob/main/src/kernel/buckyos-api/src/app_doc.rs)：提供时六个字段均必填，映射可以为空。`title/summary/description/links` 的值为字符串，`icons` 的值为序列化 ObjectId，`license` 为字符串；未知字段和非法值会在 build 时拒绝。

例如，在上面的 `app.json` 中增加：

```json
"presentation": {
  "title": {"en": "Demo", "zh-CN": "示例"},
  "summary": {},
  "description": {},
  "icons": {},
  "links": {"app_icon_url": "./icon.svg"},
  "license": "MIT"
}
```

Desktop 使用 `links.app_icon_url`，支持 HTTPS 地址、小图片 data URL，或在应用有 Web 地址时使用相对路径。`./icon.svg` 相对于应用的 Web 地址，文件需要随应用提供；`/icon.svg` 则相对于 Desktop 所在站点。网页 favicon 不会自动成为应用图标。此元数据控制应用的展示图标，不会自动在 Desktop 创建快捷方式。

`window` 声明 Desktop 和 BuckyOS 客户端怎样显示应用的窗口。字段都可以省略。下面的应用选择在手机浏览器的桌面内打开。

```json
"window": {
  "instance": "single",
  "default_mode": "windowed",
  "width": 960, "height": 640, "min_width": 420, "min_height": 280,
  "resizable": true,
  "allow_minimize": true,
  "allow_maximize": true,
  "mobile_header": "immersive",
  "mobile_browser_open": "desktop"
}
```

`instance` 为 `single`（应用只有一个窗口）或 `multi`（按窗口路径多开）；`default_mode` 为 `windowed` 或 `maximized`；四个尺寸是 1 到 16384 的整数，没有缺省值，最小尺寸不能大于对应的尺寸；`resizable: false` 是固定大小；`mobile_header` 是手机上的标题行类型：`immersive`（全面屏，标题行浮在应用页面上，页面从屏幕顶边开始画）或 `standard`（标题行有整条底色，页面从它下方开始），见 [SDK 说明](../../SDK.md#移动端的-header)。未知字段和非法值会在 build 时拒绝。打开规则见 [SDK 说明](../../SDK.md#打开应用)。

有独立站点的应用可为浏览器声明以下三个可选字段，原生客户端忽略这三个字段。

| 字段 | 含义 | 省略时 |
| --- | --- | --- |
| `browser_open_modes` | 支持的方式。数组非空，元素只能是 `"desktop"`（嵌入 Desktop）或 `"tab"`（独立网页），不能重复 | 两种方式都可用 |
| `desktop_browser_open` | 电脑浏览器偏好 | 优先 `"desktop"` |
| `mobile_browser_open` | 手机浏览器偏好 | 优先 `"tab"` |

偏好只能取 `"desktop"` 或 `"tab"`，并且必须在声明的支持列表中。只列一种方式时，电脑和手机浏览器都使用该方式，无需填写偏好。例如，禁止 iframe 嵌入的站点只需写 `"window": { "browser_open_modes": ["tab"] }`。两种方式都支持、只希望电脑默认在新标签页打开的站点可写 `"window": { "desktop_browser_open": "tab" }`。选择嵌入的站点须允许 Desktop 嵌入，详见 [SDK 说明](../../SDK.md#在浏览器中打开应用站点)。

数组顺序不影响打开方式，但会参与 AppDoc 的 ObjectId 计算。打包时保留原顺序，省略的字段不会写入 AppDoc。旧版 CLI 和安装器会拒绝未知字段，使用 `browser_open_modes` 或 `desktop_browser_open` 前请先确认打包工具和目标系统都已支持。

## 4. `dapp_meta/pikg.json`

```json
{
  "schema_version": 1,
  "output_dir": "../dapp_dist",
  "pikg_file": "demo-0.1.0.pikg",
  "sub_pkgs": {
    "web": {
      "required": true,
      "source": {"type": "path", "path": "../web/dist"}
    }
  }
}
```

| 字段 | 当前规则 |
| --- | --- |
| `schema_version` | 固定 `1`，未知版本拒绝 |
| `output_dir` | 缺省 `../dapp_dist`；相对路径以 `dapp_meta` 为基准，可显式绝对路径 |
| `pikg_file` | 缺省 `<name>-<version>.pikg`；必须为安全的 `.pikg` 单段文件名；init 会显式写入 |
| `sub_pkgs` | 非空对象；key 使用 `[A-Za-z0-9._-]+`，不能是 `.` 或 `..` |
| `sub_pkgs.*.selector` | 可选；与已知 key 的默认 OS/arch 冲突时拒绝 |
| `sub_pkgs.*.required` | 缺省 `true` |
| `sub_pkgs.*.format` | 缺省 `tar.gz`；`dir` 只用于 `aiws` 包的目录 source 和模型 App，见下文 |
| `source.type=path` | `path` 为目录或已完成 `.tar.gz`；相对路径以 `dapp_meta` 为基准 |
| `source.type=docker-image` | `image` 为本地 Docker image name/tag/ID |
| `source.type=ndn` | 只用于模型 App 的 `model` 子包：`base_url` 是下载服务的前缀，内容在 build 时用 `--content-dir` 或 `--content`/`--size` 给出（§10） |
| `sub_pkgs.model.model` | 只用于模型 App：PackageMeta 的 `model` 段（§10） |

多子包、组合包或多架构包直接编辑 `sub_pkgs`；init 只生成一个主子包。当前不提供部分 PIKG、独立子包发布或第三方 package 下载工作流。

目录 source 按稳定顺序归档，规范化 uid/gid/mtime 和 mode；已完成 `.tar.gz` 原样复制，不二次打包。输入不存在、不支持的文件类型或逃出声明输入根的链接会失败。

`format: "dir"` 的子包不打 tar.gz，而是一个 DirObject 加它引用的全部对象和 chunk（格式规范的“子包内容的形式”）：每个文件切成 32 MiB 的 `mix256` chunk（更大的文件是一个 chunk list，空文件没有 chunk），FileObject 和 DirObject 以对象 ID 互相引用，时间字段为 0。包里每个对象是一个 `objects/<objid>.json`（规范 JSON），每个 chunk 是一个不压缩的 `chunks/<chunk id>`；PackageMeta 的 `content` 和 `content_index` 的 key / `digest` 都是 DirObject 的 ID，`path` 是 `objects/<DirObject ID>.json`，`size` 是目录的 `total_size`。和上个版本相同的文件得到同样的对象和 chunk，安装时不再写一遍。这一版只有 `aiws` 包接受 `dir`；用了 `dir` 的包 entry 上限是 100000，否则 4096。

Docker build 先 inspect 固定不可变 image ID，再仅按该 ID 执行 image save；runtime image digest 与导出 `.tar.gz` 的 digest 分别记录，不混用，也不因本地镜像缺失而 pull。

## 5. 快照、可复现构建与清理

build 在临时目录完成写入和对象图验证，成功后替换输出目录；失败不留下可被 pack 接受的半成品。快照包括：

- `.buckyos-pikg-dist.json`：`schema_version/tool_version/meta_root_id/source_fingerprint/app_doc_object_id/pikg_file/generated_files/subpackages`，记录工具所有权和生成文件摘要。
- `APPDOC.json`、`PACKAGE_META.json` 和所有 `<key>.tar.gz`；`dir` 子包是 `<key>.dir.json`（DirObject ID、闭包里的全部对象、每个 chunk 在 `<key>.dir.chunks` 中的位置）和 `<key>.dir.chunks`（去重后的 chunk 字节）。
- pack 成功后才出现的最终 `.pikg`。

build/clean 必须确认目录归本 `dapp_meta` 所有。无 manifest、所有权不符、目录含非生成文件或目标与源输入/受保护目录冲突时拒绝替换或删除；不会替用户搬走额外文件。clean 删除不存在的目录按幂等成功处理；非交互 clean 需要全局 `--yes`。

pack 不重新读取 `dapp_meta`、源目录或 Docker tag。它核对快照所有权、allowlist、摘要及对象引用，写临时包，再用 CLI 同一严格 reader 回读，通过后原子替换最终 PIKG；失败保留上一成功包。

默认 AppDoc 时间取当前 Unix 秒。需要可复现构建时设置非负整数秒 `SOURCE_DATE_EPOCH`，同时固定 source、工具和运行环境；无该变量时不能因相同源码就假定 Object ID 和整包 digest 相同。升级需递增 `app.json.version`，并同步已显式写入的 `pikg_file` 与 Docker source。

## 6. `info` 与信任结果

`info` 先完成严格验证才输出成功 envelope，包含 `protocol/pikg_path/size/pikg_digest/valid`、`app` 身份与 Object ID、`app_doc`（AppDoc 全文，有签名时是验过的 claims）、各 `subpackages` 的 selector/required/package identity/payload 摘要（`payload.format` 是 `tar.gz` 或 `dir`，`dir` 子包另有 `dir: {files, directories, objects, chunks}`），以及：

| 输出 | 当前含义 |
| --- | --- |
| `app_doc_form=unsigned/signed/both` | JSON/JWT entry 的形式 |
| `canonical_match` | 恒为 `true`：同时有 JSON/JWT 而 canonical identity 不同的包直接被拒绝 |
| `signature` | `{signer_did, public_key}`：验签通过的签名人 DID 和验签用的 Ed25519 公钥（JWK 的 `x`）；没有 `APPDOC.jwt` 时为 `null` |
| `signature_validation=verified/not-present` | 有 `APPDOC.jwt` 且验签通过 / 没有 `APPDOC.jwt`。验不过的包被拒绝（`stage: signature`），不是一种结果 |
| `attached_objects` | 不属于任何 `dir` 闭包的 `objects/` 对象（收录证明、收据这类附加对象）：核对了 ID，不使用 |
| `offline_content_validation=passed` | 容器、对象图与 payload 内容通过 |
| `publication_validation=not-checked` | 未核对 BNS 当前发布状态 |

签名人是谁（本 Zone 的用户、联系人、可信发布者）由安装的 Zone 判断，包里自称的发布者不算；`info` 只给出验过的签名人。不认识的 ZIP entry 忽略。校验阶段和信任层次详见 [格式规范](https://github.com/buckyos/buckyos/blob/main/design/pikg/format.md)。

### 6.1 `sign`

```bash
npx buckyos pikg sign ./dapp_dist/demo-0.1.0.pikg                       # 当前身份
npx buckyos --identity did:bns:alice pikg sign ./demo-0.1.0.pikg --out ./demo-0.1.0.signed.pikg
npx buckyos pikg sign ./demo-0.1.0.pikg --key ./publisher.pem --did did:bns:alice
buckyos pikg sign ./dapp_dist/garden-0.1.0.pikg --as-agent                 # Agent 容器里：用这个 Agent 的私钥
```

先按 `info` 验证整个包，再签 AppDoc，写回 `APPDOC.jwt`（保留 `APPDOC.json`，形式为 `both`；已有签名时替换），回读验证后替换原文件或写到 `--out`。`APPDOC.jwt` 是 compact JWS：header `{"alg":"EdDSA","kid":"<签名人 DID>","jwk":{"kty":"OKP","crv":"Ed25519","x":"<公钥>"}}`，claims 就是 AppDoc。签名不改 AppDoc 的 Object ID，只改整包的 `pikg_digest`（结果里有新旧两个 digest）。

用哪把钥匙：`--key`（PKCS#8 PEM 的 Ed25519 私钥）要同时给 `--did`；否则用 `--identity` 选的身份，没有选时用找到的唯一身份（`~/.buckyos` 下带 `authentication.private.pem` 的身份，在节点上是本机设备身份），找到多个时要用 `--identity` 指定。只存在钱包里的私钥（BuckyOS App）在这里签不了；用 `authentication.keyref.json` 的身份同样不支持。

Agent 签自己做的包：`--as-agent`（不能和 `--key`、`--did` 一起用）用环境里的会话（Agent 容器的 `BUCKYOS_APPCLIENT_SESSION_TOKEN` 和 `BUCKYOS_TOOL_ENDPOINT`）调 control-panel 的 `agent.sign_app_doc { app_doc }`，由 Zone 用调用的这个 Agent 自己的私钥签（私钥不离开 Zone，只读 Agent 和不是 Agent 的会话被拒，退出码 4），回读验证签名人和公钥后写回；结果的 `signer_source` 是 `agent`。不带 `--as-agent` 时，本机找不到身份而环境里有会话，也这样签。在那个 Zone 里，本 Zone 的 Agent 签的包算自签；Agent 来装没人签的包按“从外面来”算（buckyos `doc/pikg/types.md` §7），所以 Agent 做的花园、App、skill 包先签再装。这一步要连 Zone（命令的 `network_access` 因此为 true），其余 `pikg` 命令仍然离线。

## 7. AI Workspace 包（`aiws`）：控件与模板

`categories:["aiws"]`，`pkg_list` 只能含 `aiws`，payload 是 AIWS bundle：`aiws-manifest.json`（`manifest_version`、`purpose: "aiws"`、`controls[]`、`workspace_templates[]`）加每个控件的平铺目录 `controls/<dir>/`（`component.json` 与其文件）和每个模板的 `templates/<id>/`（`snapshot.json`、`objects/`、`chunks/`，管理者导出的模板还有 `permissions.json`）。一个包可以只有控件、只有模板（画报包就是这样），或两者都有；模板要用的控件随包带上。`build` / `pack` / `info` 都按清单重算每个控件和模板的内容摘要并预检 `component.json` 与模板的形状、快照和所需控件，与 AI Workspace 服务安装时的校验一致；`info` 在结果里多出 `aiws`（`manifest_version`、`controls`、`templates`）。大的包可以用 `dir` 形式（§4）。安装按 buckyos `doc/pikg/types.md` §2 的规则 A：Zone 管理员，或管理员的读写 Agent 替主人装（包的风险等级不是 `high` 时不要密码，`high` 的返回 `[install:password_required]`，CLI 报 `PASSWORD_REQUIRED`，退出码 4，交给主人用密码装）。入口：`buckyos app install <x.pikg>`（control-panel 核对计划指纹后转交 aiworkspace `ext.install`，不建 AppSpec、不起服务）、系统安装对话框，或命令行 `buckyos aiws library install <x.pikg>`（直调 `ext.install`，装进调用者自己的库；Agent 装进主人的库）。从工作区导出见 `buckyos aiws ext-export --pikg`；协议见 buckyos `src/frame/aiworkspace/README.md` “Extension controls”。

## 8. Agent skill 包

独立 skill 包使用 `categories:["agent_skills"]`，必须有 App name，且 `pkg_list` 只能含 `agent_skills`。

source 的布局（平铺的 `<dir>/<name>.md` 不是 skill，包里出现即报错）：

| 路径 | 内容 |
| --- | --- |
| `cmd_skills/<name>/SKILL.md` | work skill（kind `work`；`scope` 含 `ui` 的也在这里） |
| `plan_skills/<name>/SKILL.md` | plan skill：如何拆解、排序、验收，不写具体命令 |
| `goal_skills/<name>/SKILL.md` | goal skill |
| `<dir>/<name>/references/**` | 手册按需读的材料，可选 |

skill 是纯文本：包里只有上面这些路径，每个文件都是 UTF-8 文本，不带命令也不带安装脚本。出现 `tools/**`（`tools/<name>/bin`、`install.toml`、脚本）或非 UTF-8 文件的包会被拒绝。手册用到的命令来自标准层或扩展包（`buckyos ext-tools`、`pikg init --kind ext-tools`），skill 只在 front matter 的 `commands` 里写名字。包的内容摘要是 `sha256:<hex>`，对按路径排序的 `<path>|<文件 sha256>\n` 各行求 sha256，与 Agent 安装计划里的 `digest` 相同；`pikg doctor` 的 `skill_lint` 项在通过时给出它。

`SKILL.md` 的 front matter：`name`（要与目录名相同）、`description`、`requires`、`commands`（逗号分隔的命令名；标准层命令不写）、`scope`（`work` 缺省 / `ui` / `ui, work`）、`baseline`（`standard` / `extended`）、`platforms`（`linux, macos, windows`）。`scope` 与 `commands` 只有 work skill 能写。

`pikg build` 和 `pikg pack` 对打出来的 `agent_skills` 子包和 Agent 模板 `agent` 子包里的 `cmd_skills/`、`plan_skills/`、`goal_skills/` 跑同一组检查，出错就不产出（`SKILL_LINT_FAILED`，`details.errors` 列出各项）；`pikg doctor` 对 `agent_skills` 子包的 source（目录或 `.tar.gz`）多做一项 `skill_lint`，规则与 Agent 安装时的检查相同（实现在 `cli/modules/skill_lint.ts`，对应 buckyos `src/frame/lib_opendan/src/skills.rs`）。装不上的问题让该项为 `error`、`healthy` 为 `false`：布局不对、缺 `SKILL.md`、带了 `tools/`（提示改做扩展包）、有非 UTF-8 文本的文件、front matter 的固定词或 `name` 不符、plan / goal skill 声明了 `scope` 或 `commands`。其余列在 `warnings`（`code` / `level` / `where` / `note`），不影响 `healthy`：`no_description`、`undeclared_commands`、`unused_commands`、`ui_manual_large`（正文超过 16 KiB）、`plan_manual_large`（超过 3 KiB）、`plan_depends_on_commands`，以及安装时会给 owner 看的风险项（`ui_scope`、`network_script`、`package_manager`、`privilege`、`secrets`）。

```bash
npx buckyos skill install ./dapp_dist/hello-skills-0.1.0.pikg --agent <agent_id>
npx buckyos skill install ./skills --agent <agent_id>          # 目录：作者试用，包名取目录名
```

`buckyos skill`（都带 `--agent <id>`，走 Agent 的 kRPC；删除、启用 / 禁用、UI 集合只有 owner 能做；装 PIKG 要求既是 Zone 管理员、又是这个 Agent 的 owner，装目录和草稿只要 owner）：

| 命令 | 作用 |
| --- | --- |
| `list [--kind work\|plan\|goal] [--scope ui\|work] [--all] [--stats]` | 缺省不列未启用的；`--all` 连同草稿一起列；`--stats` 带冻结次数和 `usage_none` |
| `status [--runtime <id>]` | 每个 work skill 在该 runtime 上是否可用、命令是否齐 |
| `install <source> [--from pikg\|dir\|url\|did] [--runtime <id>] [--replace]`、`install --draft <slug>` | 先取安装计划与风险清单，确认后安装；`--runtime` 只决定计划里拿哪个 runtime 核对手册的 `commands` |
| `remove <name> [--kind]`、`disable <name> [--kind] [--reason]`、`enable <name> [--kind]` | 删除（仅 installed / imported）、禁用、启用 |
| `uninstall <app_id>` | 删除一个包带来的全部 skill（包按 AppId 认，`skill list --json` 的 `install.pikg.app_id`；目录和草稿装的按包名）；被它替换的内置 skill 恢复 |
| `ui-list`、`ui-add <name>`、`ui-remove <name>`、`ui-reset` | 新对话默认带的手册；结果里有 `total_bytes`；`ui-reset` 恢复成模板点名的那些 |
| `self-improve [duty] [on\|off]` | 查看或开关自我改进 Goal 的各项职责 |
| `import (<file> \| <url> \| -) [--name <slug>] [--scope work\|ui\|plan] [--runtime <id>]` | 把一段文本交给 Agent 写成草稿，不安装 |
| `drafts`、`draft-show <slug> [--file <path>]`、`draft-discard <slug>` | 草稿的列表、查看、丢弃 |

`skill install` 的来源是本地 `.pikg`、HTTP(S) URL（下载到本机后同样离线校验）、布局同上的目录，或 `--draft <slug>`（Agent 自己读草稿）。Catalog DID 目前拒绝（`SKILL_SOURCE_UNSUPPORTED`）：Catalog 还不能把 skill PIKG 交给 CLI。PIKG 先由 TypeScript reader 严格验证（不超过 64 MiB），再经 Control Panel 的 `apps.staging.finalize` 放进 Zone，CLI 只把引用 `pikg: { content_obj_id, pikg_digest }` 交给 Agent，Agent 自己读包、再验一遍并定安全等级和风险等级；身份是 AppId，同版本不同内容和更低的版本被拒，更高的版本会移除新版本里没有的 skill。目录在发送前跑一遍 `skill_lint`，skill 目录下的普通文件（每个 `{ content: <base64> }`）交给 Agent，其他文件在 `ignored_files` 中列出；`tools/` 下的文件也会读进包，好让 lint 和 Agent 明确拒绝，而不是悄悄丢掉。流程是 `skills.install_plan`（不落盘）→ 展示计划和风险 → 确认 → `skills.install`（带 `plan_digest`）：安装只是检查和复制，不运行任何东西；计划会列出手册点名但该 runtime 上缺的命令和能带来它们的扩展包，这不阻止安装；`--yes` 接受任何风险等级；交互终端问 `[y/N]`；非交互且没有 `--yes` 以 `CONFIRMATION_REQUIRED` 退出，错误的 `details.plan` 带着计划。`remove`、`draft-discard` 同样在非交互时要 `--yes`。普通 Rust App Installer 不安装此类型。

包样例与 Session 冻结语义见 [skill 样例](https://github.com/buckyos/buckyos/blob/main/test/skills_pikg_sample/README.md) 和 [OpenDAN 开发指南](https://github.com/buckyos/buckyos/blob/main/design/sdk/OpenDAN_Agent_Dev_Guide.md)。

## 9. 实现、失败与验证

读取与校验在 SDK 里（[src/pikg](../../src/pikg/)），不依赖 CLI 宿主，浏览器、Deno、Node 都能用：

```ts
import { pikg } from 'buckyos'          // 或 'buckyos/browser'、'buckyos/node'
const info = await pikg.inspectPikgBlob(file)               // File / Blob
const same = await pikg.inspectPikgBytes(bytes)             // Uint8Array
const quick = await pikg.inspectPikgBlob(file, { contents: false })  // 只验结构、AppDoc、签名、对象图
```

失败抛 `pikg.PikgError`（`code: 'INVALID_PACKAGE'`、`stage`、`entry`）。`.pikg` 的媒体类型是 `application/vnd.buckyos.pikg+zip`（`pikg.PIKG_MEDIA_TYPE`，`content_mime` 按扩展名给出），判断一个文件是不是包仍然看内容。浏览器里 gzip / deflate 用 `DecompressionStream`，验签用 WebCrypto 的 Ed25519。CLI 的 [pikg.ts](../../cli/modules/pikg.ts)、[pikg_protocol.ts](../../cli/modules/pikg_protocol.ts)、[pikg_archive.ts](../../cli/modules/pikg_archive.ts) 在它上面加宿主文件、写包和快照，离线回归在 [pikg_test.ts](../../cli/tests/pikg_test.ts)。Rust reader（buckyos `buckyos-api` 的 `pikg.rs`）是另一份实现，两边读同一组样例和拒绝向量（buckyos `test/app_installer_test/pikg_samples/vectors/`，[pikg_vectors_test.ts](../../cli/tests/pikg_vectors_test.ts)）。

所有命令使用统一 JSON envelope；参数/schema 错误为 usage error，容器/对象图错误为 `INVALID_PACKAGE`，不安全清理为 `UNSAFE_CLEAN_TARGET`，失败不会生成伪 Task ID。诊断写 stderr，错误码和退出码以 [errors.ts](../../cli/core/errors.ts) 为准。

本页不重复 App 安装命令。普通 App 首装、本地新包升级、Catalog 升级、回到上一个版本及 `app publish` 上架见 [App 模块](app.md)；完整应用教程见 [快速入门](https://github.com/buckyos/buckyos/blob/main/design/sdk/app-dev-quickstart.md)。

## 10. 模型 App（`model`）

一个权重模型（某个模型的一个量化档）在 BuckyOS 里是一个类型为 `model` 的 App（buckyos `notepads/local-model-runtime-todo.md` §4.3、§4.6，格式定义在 `kernel/buckyos-api/src/local_models.rs`）。它没有 `.pikg`：权重放在下载服务（cyfs-ndn-dir）上，App 只按引用给出它们。`pikg build` 产出 AppDoc 和权重子包的 PackageMeta，`pack` 拒绝这种快照（`MODEL_APP_HAS_NO_PIKG`），`.pikg` 的 reader、`build`/`pack` 的对象图校验遇到 `app_type: model` 一律拒绝（`stage: appdoc`）。

```bash
npx buckyos --non-interactive pikg init . --name qwen3-5-4b-q4-k-m --owner did:bns:buckyos --kind model \
  --source https://dl.example.org/ndn/models
# 填 dapp_meta/pikg.json 的 sub_pkgs.model.model，app.json 的 show_name
npx buckyos pikg doctor ./dapp_meta
SOURCE_DATE_EPOCH=1800000000 npx buckyos pikg build ./dapp_meta --content-dir /srv/ndn/models/qwen3.5-4b-q4_k_m
# 权重已经对象化过：npx buckyos pikg build ./dapp_meta --content cydir:<hex> --size <总字节数>
```

官方模型 App 的名字是 `<目录里的模型 id>-<量化档>`，`.`、`_` 等换成 `-`（`pikg.modelAppName('qwen3.5-4b', 'q4_k_m')` 是 `qwen3-5-4b-q4-k-m`），所有者和作者是 `did:bns:buckyos`，DID 是 `did:bns:<名字>.buckyos`；`doctor` 在名字不符时给出 `official_name`。`app.json` 的 `categories` 是 `["model"]`，不申请权限、不挂载数据、不声明端点、窗口或内容处理器（引擎由 node_daemon 按调度器分配的端口启动），`service_config_tips` 为 `{}`。

`pikg.json`：

```json
{
  "schema_version": 1,
  "output_dir": "../dapp_dist",
  "sub_pkgs": {
    "model": {
      "selector": {},
      "required": true,
      "format": "dir",
      "source": { "type": "ndn", "base_url": "https://dl.example.org/ndn/models" },
      "model": {
        "schema": "buckyos.model/1",
        "catalog": { "driver": "qwen", "id": "qwen3.5-4b" },
        "variant": "q4_k_m",
        "format": "gguf",
        "mode": "chat",
        "files": [{ "role": "model", "name": "Qwen3.5-4B-Q4_K_M.gguf" }],
        "mem_mb": { "base": 3200, "per_1k_ctx": 40 },
        "defaults": { "ctx_size": 16384, "parallel": 1 },
        "license": { "name": "Apache-2.0", "url": "https://…/LICENSE" },
        "upstream": [{ "name": "Qwen3.5-4B-Q4_K_M.gguf", "url": "https://huggingface.co/<org>/<repo>/resolve/<commit>/<file>", "sha256": "<64 位小写十六进制>", "size": 2740000000 }],
        "origin": "上游官方仓库，或社区量化（写明是谁、哪次提交）"
      }
    }
  }
}
```

只能有 `model` 这一个子包，没有 `pikg_file`。`model` 段的字段和 Rust 的 `ModelPackageInfo` 一一对应（`mode` 是 `chat`/`embedding`/`rerank`；`files` 至少有一个 `role: "model"`，`name` 是权重目录顶层的文件名；`mem_mb`、`upstream`、`origin` 可选），不认识的字段拒绝：它原样进入 PackageMeta，是对象 ID 的一部分。`doctor` 的 `model_metadata` 一项列出还缺什么。

`build` 的输入二选一：`--content-dir <dir>` 就地读权重目录（不拷贝），按 PIKG `dir` 形式算出 `cydir`（根目录名为 `model`），并在同一遍读取里核对 `upstream` 每个文件的 sha256 和大小（不符：`UPSTREAM_MISMATCH`）；`files` 和 `upstream` 里的文件必须在目录顶层。`--content cydir:<hex> --size <bytes>` 直接给出已经对象化的结果。

下载服务（cyfs-ndn 的 `NdnDirServer`，`dirobj.meta` 目录）对象化的是同一个目录，所以 `--content-dir` 的闭包按它的规则算：

- 按名字不算进闭包，在任何一层都一样，也不看它是文件、目录还是链接：以 `.` 开头的名字（`.DS_Store`、`._*`、`.git`、`.cache`、`.Trashes`、`.Spotlight-V100` 等）；下载服务自己的 `*.cyobj`、`dirobj.meta`、`object.template`；文件管理器留下的 `__MACOSX`、`Thumbs.db`、`ehthumbs.db`、`desktop.ini`、`$RECYCLE.BIN`、`System Volume Information`（大小写完全相同才算）。
- 两边读法会不同的条目直接拒绝（`INVALID_SOURCE`），不会发布出对不上的 `cydir`：指向目录的符号链接、悬空的符号链接、指向目录外的符号链接、特殊文件。指向目录内文件的符号链接按那个文件算，两边一样。
- 不含上面这些名字的目录，`cydir` 与 buckyos `PikgDirContent::from_local_dir(dir, "model")` 逐对象一致。
- 只有 `--content-dir` 这样算：打进 `.pikg` 的 `dir` 子包和 `.tar.gz` 子包不跳过任何名字，照旧跟随根内的目录链接。PackageMeta 是 FileObject 的形态：`name` 是 `all.model.<AppId>`，`content` 是 `cydir`，`size` 是总字节数，外加 `version` 和 `model` 段；`pkg_list.model` 是 `{pkg_id: "all.model.<AppId>#<版本>", pkg_objid: <PackageMeta ID>, source_url: "<base_url>/<PackageMeta ID>", selector: {}, required: true}`。

`dapp_dist` 里的产物：

| 文件 | 内容 |
| --- | --- |
| `APPDOC.json` | AppDoc（明文 JSON，不签名：它随订阅源发布，可信来自订阅源的签名） |
| `model.package_meta.json` | 权重子包的 PackageMeta |
| `pkg:<PackageMeta ID>.cyobj` | 同一个 PackageMeta，cyfs-ndn-dir 的 `.cyobj` 记录（`{obj_type, obj_id, obj_json}`），放到下载服务上权重旁边，`<base_url>/<PackageMeta ID>` 取到它；文件名带冒号，所以 build 不在 Windows 上做 |
| `<App 名>.model_app.json` | config_feed `local-models` 命名空间的条目 `{schema_version: 1, app_did, app_doc, package_meta}`，放进 buckyos `src/frame/local_models/model_apps/apps/` 后要重新 `config-feed lock` |
| `model.closure.json` | 只在 `--content-dir` 时：`cydir` 的闭包（`root`、`total_size`、每个对象），用来和下载服务对象化的结果逐个比对 |

同样的输入（含 `SOURCE_DATE_EPOCH`）得到同样的对象 ID。SDK 里对应的是 `pikg.validateModelApp(appDoc, packageMeta, objects?)`（AppDoc 规则、`pkg_objid` 等于 PackageMeta 的 ID、内容是 `cydir`、`model` 段合法，给了闭包时再走一遍 `walkDirClosure`）、`pikg.validateModelAppFeedItem`、`pikg.modelPackageInfoErrors` 和 `pikg.modelAppName`。离线回归在 [pikg_test.ts](../../cli/tests/pikg_test.ts)（`L3-3`），样例条目是 [model-app-v1.model_app.json](../../cli/fixtures/model-app-v1.model_app.json)。
