# ReadX

> 用耳朵刷 X。自动滚动定位到 X (Twitter) 的下一条帖子，识别它的语言，用对应语言的音色朗读出来。

**[English](#english)** · 中文

---

## 它解决什么问题

刷 X 的时候你其实只想"知道大家在说什么"，但眼睛和手都被绑住了。ReadX 把时间线变成一条可以听的流：

- **自动滚动定位** —— 不用手滚，它自己把下一条帖子对准阅读位置
- **按语种朗读** —— 英文用英文音色，中文用中文音色，日文用日文音色，全自动
- **翻译成你想听的语言** —— 指定「朗读语言」后，外语帖子会先翻译再朗读；
  **帖子本来就是该语言时直接读原文**，不做无谓的翻译
- **不打断你** —— 你一旦自己滚动，它立刻让位，跟着你的位置继续读
- **跳过没什么可读的** —— 推广帖、纯图片帖、以及短于你设定字数的帖子都可以跳过；
  链接和 @提及不算字数，所以「看这个 https://t.co/...」仍然算短帖
- **可以彻底关掉** —— 控制条上的 ✕ 让它从所有 x.com 页面消失，刷新也不会回来
- **长帖自动展开** —— 时间线里被「Show more」折起来的长帖，读之前会先点开，
  否则只能读到前半截（而且会把「Show more」念出来）
- **智能筛选（默认关闭）** —— 让 LLM 逐条判断：跳过 / 只念要点 / 读全文。
  判定看的是**上下文包**（正文 + 引用帖 + 回复对象 + 最近几条同话题），
  不是一个孤零零的句子。跳过的随时能在控制条上补读
- **控制条显示当前语音** —— 一眼看出实际调的是哪家、哪个模型
  （比如「本地语音服务 · Qwen3-TTS 1.7B bf16」），降级回系统语音也看得见
- **本地优先** —— 本机跑着 TTS 服务（Kokoro-FastAPI 一行 Docker 起）时优先用它：
  不按字数计费、音频不出机器。它没在跑就自动回落到你选的在线服务商，
  回落几乎无感（本机连接会被立刻拒绝）。
  音色 ID 对着真跑起来的 Kokoro-FastAPI 核过

  **设置页有一键预设**（Kokoro / Qwen3-TTS / VoxCPM 1.5）—— 点一下自动填好
  地址、模型名、音色，不用自己查。

  **中文更自然的话推荐 Qwen3-TTS**（Apple Silicon 上走 MLX）：

  ```bash
  ./scripts/setup-local-tts.sh      # 建环境 + 装依赖，跑完会打印启动命令
  ```

  手动装的话，**必须是 `mlx-audio[server]`**，少了 `[server]` 会报
  `No module named 'fastapi'`：

  ```bash
  pip install "mlx-audio[server]"
  python -m mlx_audio.server --host 127.0.0.1 --port 8001
  ```

  > 如果报 `No module named 'pkg_resources'`，说明装的是老的 `webrtcvad`：
  > `pip install "setuptools<81"` 可以救，但正确做法是装 `[server]`
  > （它拉的是 `webrtcvad-wheels`，不依赖 pkg_resources）。

  这个服务按请求里的 `model` 选模型，所以换模型不用重启：
  Qwen3-TTS 和 VoxCPM 都走同一个 8001。

  > ⚠️ **不要用官方的 `qwen-tts` PyTorch 包**。实测（M4 Max / 36GB）：
  > - `device_map="mps"` + `float16` **直接崩**：`probability tensor contains inf/nan`
  > - 换成 `bfloat16` 能跑，但实时因子 **1.44x**（比实时还慢）
  > - 而且官方包**没有 HTTP 服务**，只有 Gradio demo
  >
  > 同样的权重走 MLX（bf16）实时因子是 **0.31x** —— 快 4.6 倍，还能直接用。

  设置页有「Qwen3-TTS」一键预设：地址 `http://127.0.0.1:8001/v1`、
  模型 `Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16`、音色 `vivian`。
  9 个内置音色，支持 `instruct` 参数用自然语言指定语气。

### 翻译用的是什么

Chrome 138+ 内置的**设备端** Translator API：免费、离线、**模型下载之后内容完全不出本机**。
代价是可用性受硬件门槛限制（官方要求 16GB 内存 / 22GB 空闲磁盘 / 4 核），
用不了时**自动降级读原文并说明原因**，绝不会静默什么都不读。

`TranslationProvider` 是接口化的，后续接 LLM（自备 Key，社媒文本的译文质量更好）不影响上层。

### 朗读用的是什么

两层可切换：**系统语音**（零配置、离线）和**云语音**（音色自然、需要自备凭据）。
云语音下面是**可插拔的服务商**：

| 服务商 | 凭据 | 音色特点 |
| --- | --- | --- |
| [豆包](src/tts/providers/doubao.ts)（火山引擎） | **API Key + App ID** | 30+ 音色，**按语言区分**（中文音色读英文会怪） |
| [OpenRouter](src/tts/providers/openrouter.ts) | API Key | 一个 Key 用多家模型，含豆包的 `seed-audio-1-0` |
| [OpenAI](src/tts/providers/openai.ts) | API Key | 音色**语言无关**，中英文共用一个音色 |

> ⚠️ **豆包的 App ID 必须填。** 它和 API Key 是**一起发**的（`X-Api-App-Id`
> 是应用配置，不是认证因子）。只填 API Key 会得到
> `requested resource not granted` —— 一个看起来像"服务没开通"、
> 实际是"没告诉我你是哪个应用"的错误。App ID 和 API Key 都在控制台的
> 「语音技术 → 应用管理」页面。

**加一家新的服务商 = 写一个 spec 文件 + 在 [registry](src/tts/providers/index.ts) 里加一行。**
设置项、background 的分发、设置面板的输入框、域名权限申请全都从注册表读，
不需要动别的地方。契约由 [registry.test.ts](src/tts/providers/registry.test.ts) 守着 ——
漏声明任何一项都会在那里立刻炸掉，而不是等用户点了播放才发现"没有可用于该语言的音色"。

**隐私**：默认安装**不碰任何第三方域名**。云语音的域名走 `optional_host_permissions`
（而且是从注册表自动推导出来的），只有你主动去选项页启用某家并同意授权，
文本才会发出去 —— 启用那一刻界面上会写明"文本会发送到 X 的服务端"。

**云语音失败会自动降级**：没填凭据、没授权、网络断、额度用尽、音色失效 ——
任何一种都只会让这一句切回系统语音继续读，并把原因显示在控制条上，
绝不让用户面对"点了播放却什么都没有"。

---

## 快速开始

### 1. 环境要求

- Node.js ≥ 20（开发时用的是 25.9）
- Chrome / Edge 等 Chromium 内核浏览器

### 2. 安装依赖

```bash
npm install
```

> **本机注意**：这台机器的 `~/.npm/_cacache` 里有 root 权限的残留文件，直接跑 `npm install` 会报 `EPERM`。
> 仓库里的 `.npmrc` 已经把缓存重定向到项目内的 `./.npm-cache`，所以**不需要 sudo**，
> 直接 `npm install` 就行。如果仍然报错，用
> `npm_config_cache="$PWD/.npm-cache" npm install` 显式指定。
>
> 想一劳永逸修掉可以执行 `sudo chown -R 501:20 ~/.npm`。

### 3. 启动开发模式

```bash
npm run dev
```

WXT 会自动打开一个装了本插件的 Chrome，**内容脚本支持热更新**——改完代码在 x.com 页面上直接生效，不用手动刷新。

> **两个容易踩的坑（都已处理，但值得知道）：**
>
> - **`web-ext` 是 devDependencies 里的必需项。** WXT 靠它拉起浏览器；这个 import 失败时
>   WXT 会**静默退化成「请手动加载」**，不报任何错。如果你看到 `Load ".output/chrome-mv3-dev" as an unpacked extension manually`，
>   就是这个原因。手动加载也可以：`chrome://extensions` → 开发者模式 → 加载已解压的扩展程序 → 选 `.output/chrome-mv3-dev`。
> - **dev 用的 Chrome profile 是持久化的**（`.chrome-profile/`，已 gitignore）。
>   Chrome 内置 AI 的语言包存在 profile 里，web-ext 默认用临时 profile ——
>   那样每次 `npm run dev` 都要重新下载一遍翻译模型（实测 12 秒）。
>   顺带一提，这也意味着**手动加载到你自己常用的 Chrome 里，能直接复用它已下载的语言包**。

### 4. 不用登录 X 也能调试（推荐先跑这个）

另开一个终端：

```bash
npm run mock
```

它会打印两个地址：

| 地址 | 用途 |
| --- | --- |
| http://localhost:5174 | **模拟时间线** —— 复刻了 X 真实 DOM 结构，含中/英/日/俄/阿/韩/西/法帖子、emoji、引用帖、纯图片帖、推广帖。点右下角控制条的 ▶ 就能听到效果 |
| http://localhost:5174/probe.html | **设备端翻译能力检测** —— 见下文「翻译能力检测」 |

按 `Ctrl+C` 停止。如果提示端口被占用，它会**自动改用下一个可用端口**并打印实际地址；
想腾出原端口：`kill $(lsof -nP -iTCP:5174 -sTCP:LISTEN -t)`。

这条调试路径很重要：x.com 需要登录、难自动化，而 `playground/` 里的 DOM 结构和单元测试共用同一份"唯一真相"（`playground/fixtures/x-dom.js`），所以本地验证是有意义的。

### 5. 在真实的 x.com 上使用

开发模式下插件已经装好了，直接打开 https://x.com/home ，点右下角控制条上的 ▶。

### 6. 构建正式版本

```bash
npm run build
npm run zip
```

产物在 `.output/chrome-mv3`，压缩包在 `.output/readx-<version>-chrome.zip`。

手动加载：Chrome → `chrome://extensions` → 打开「开发者模式」→「加载已解压的扩展程序」→ 选 `.output/chrome-mv3`。

---

## 怎么用

| 操作 | 方式 |
| --- | --- |
| 开始 / 暂停 | 右下角控制条 ▶，或 `Alt+Shift+P`，或点插件图标用 popup |
| 下一条 | `Alt+Shift+N` |
| 上一条 | `Alt+Shift+B` |
| 停止 | 控制条 ⏹ |
| 调语速 / 音量 / 音色 | popup |
| 跟随你的滚动 | 直接用手滚 —— 它会让位，并从你停下的位置继续读 |

---

## 翻译能力检测（下一阶段的前置调研）

规划中的「指定朗读语言 → 自动翻译」打算用 **Chrome 138+ 内置的 `Translator` API**：设备端、免费、离线、内容不出本机。
但它有两个必须提前摸清的未知数，所以仓库里有两套互补的检测工具。

### 工具一：`playground/probe.html`（普通网页上下文）

```bash
npm run mock
```

打开 <http://localhost:5174/probe.html>。

回答的问题：**这台机器到底能不能跑设备端翻译。**
它会显示 Chrome 版本、API 是否存在、`availability` 状态，并且可以**真的下载语言包并翻译一句话**（下载必须在按钮点击里触发，这正是 `Translator.create()` 的硬性要求）。

#### 实测结论（Chrome 153 / 154，macOS）

| 项目 | 结果 |
| --- | --- |
| `typeof Translator` | `function` |
| `Translator.availability(en→zh)` | `downloadable` → 下载后 `available` |
| 首次下载 en→zh 语言包 | **12.2 秒**，136 次 `downloadprogress` 事件（约 11 次/秒，进度条很顺） |
| 翻译质量 | 可用（"获得创业想法的最好方法是不要考虑创业的想法。它是寻找问题，最好是你自己遇到的问题。"） |

**各个 JS 上下文的可见性**（扩展「能力检测」页实测）：

| 上下文 | `Translator` | 结论 |
| --- | --- | --- |
| 扩展页面（选项页） | `function` | 也能在设置页预下载语言包 |
| **内容脚本 isolated world** | **`function`** | ✅ **翻译直接写在 content script 里** |

当时还测了页面的 MAIN world（同样是 `function`），作为「万一 isolated world 拿不到」的退路。
既然这个退路用不上，**MAIN world 脚本和事件桥已经从生产包里删掉了** ——
往 x.com 注入 MAIN world 脚本是没必要的信任面，而且是纯粹的死代码。
需要复查这段历史时：`git show be2d8eb:src/entrypoints/main-world-probe.content.ts`。

⚠️ 同一份数据里 **`LanguageDetector.availability() = unavailable`** —— 这个 API 要么模型已就绪要么直接不可用，
**没有 `downloadable` 中间态**（另一台 profile 上它曾显示 `available`）。
所以它不能作为可靠的「第 4 层语种识别」，三层识别方案保持不变。

👉 **产品含义：首次使用必须给用户一个可见的下载进度，否则会有十几秒的"点了没反应"。**
这个下载是**一次性**的，之后 `availability` 直接是 `available`。
另外 `downloadprogress` 的 `e.loaded` 是 0~1 的**比例**（不是字节数），`total` 恒为 1。

#### 如果卡在「下载中」

排查页会带超时和日志，能区分「一次进度事件都没收到」（下载没启动）和「收到了但走不动」（被拦）。另外：

- `chrome://on-device-translation-internals` —— 列出所有语言包，**支持手动下载**，并显示下载失败的原因。
  翻译需要源语言和目标语言**两个包都装**（如 en 和 zh）。**如果这个页面打不开或为空，说明本机根本不支持内置翻译。**
- `chrome://flags/#translation-api` —— 「Experimental translation API」需设为 Enabled（若已无此项，说明特性已转正）
- `chrome://components` —— 找 Translation / Optimization Guide 相关条目，检查更新；版本停在 `0.0.0.0` 就是组件没下发

页面上的「对比测试：语言检测模型」按钮可以区分故障范围：语言检测模型小得多，
**它能下载而翻译不能 → 问题只在翻译语言包；两个都下不来 → 内置 AI 整体没启用。**

### 工具二：扩展的「能力检测」页（三种 JS 上下文）

点插件图标 → 「能力检测」，或 `chrome://extensions` → ReadX → 扩展选项。

回答的问题：**内置 AI 在内容脚本的 realm 里到底可不可见。**
内置 AI API 挂在 `window` 上，而内容脚本跑在 isolated world —— 那是另一个 JS realm，两者并不共享。
它会同时报告：

| 上下文 | 意义 |
| --- | --- |
| 扩展页面（选项页） | 能否在设置页里预下载语言包 |
| **内容脚本 isolated world** | **我们的代码真正运行的地方，最关键** |

> 早先这里还报告页面的 MAIN world（作为 isolated world 不可用时的退路）。
> 实测证明 isolated world 直接可用，所以那条路径连同 MAIN world 脚本一起删除了。

它给出的结论只有两种：

- **可用** → 翻译直接用设备端模型，免费离线
- **不可用**（Chrome < 138 / 硬件不达标） → 自动降级为只朗读原文，并说明原因

`chrome://on-device-translation-internals` 可以看到 Chrome 自己关于语言包下载和硬件判定的详情。

---

## 命令行

```bash
npm run dev
npm run build
npm run zip
npm run test
npm run compile
npm run mock
npm run smoke
npm run shoot
```

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发模式（热更新） |
| `npm run build` | 构建 |
| `npm run zip` | 打包（先自动清掉 `.output` 里旧的压缩包） |
| `npm run test` | 单元测试（178 个） |
| `npm run compile` | 类型检查 |
| `npm run mock` | 启动本地 mock 时间线 |
| `npm run smoke` | 端到端冒烟测试（中英各一遍 + 正式包装载验证） |
| `npm run shoot` | 自动截商店要的图 |
| `npm run mock:tts` | 启动假的 OpenAI 兼容 TTS 服务（给端到端测试用） |
| `npm run verify:local-tts` | 用**真的**本地 TTS 服务验一遍（需要先 `docker run`） |

> `smoke` / `shoot` / `verify:local-tts` 都会**真的把扩展装进 headless Chrome
> 跑一遍** —— 这是唯一能发现「构建通过、测试通过、但 Chrome 装不上」
> 那类问题的办法。
>
> `verify:local-tts` 需要你自己先跑一个本地 TTS 服务，例如：
>
> ```bash
> docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
> npm run build:screenshot
> npm run verify:local-tts
> ```
>
> 它判断"真的出声了"不看状态文字，而是看**句子计数器有没有自动推进** ——
> 那只在前一段音频播完（`ended` 事件）之后才会发生。
>
> 命令块不带行内注释是有意的：注释被一起粘进终端会变成参数。

### 为什么需要 `npm run smoke`

单元测试和真实浏览器之间有一条缝，**只有真的装进去才会暴露的问题都掉在这里**：
i18n 的 key 含非法字符、占位符写错、Chrome 替换占位符时损坏中文标点 ——
这三个全都通过了构建、`tsc` 和全部单元测试，因为测试直接读 `messages.json`，
绕过了 Chrome 的校验。

冒烟测试做的是：装进 headless Chrome → 打开 mock 时间线 → 点播放 →
断言状态推进、高亮框出现、句子在变 → 再检查设置页和 popup →
全程无控制台报错、界面上没有残留的 `{0}` 记号或裸露的 key。**中英各跑一遍**，
因为 i18n 的 bug 常常只在某一种语言下出现。

---

## 架构

```
src/
├── entrypoints/
│   ├── background.ts          # 快捷键、语种识别兜底、跨标签页诊断广播
│   ├── content/
│   │   ├── index.tsx          # 内容脚本入口：装配 + 生命周期
│   │   └── Overlay.tsx        # 悬浮控制条 + 高亮框（Shadow DOM 隔离）
│   ├── options/               # 完整设置 + 翻译能力检测页
│   └── popup/                 # 快捷控制面板
├── diagnostics/               # Chrome 内置 AI 能力探测
│   ├── probe.ts               # 探测 Translator / LanguageDetector 在当前 realm 的可见性
│   └── pageProbe.ts           # 在内容脚本 realm 里探测一次
├── translate/                 # 翻译层
│   ├── provider.ts            # 引擎接口（为了以后接 LLM / 云 MT）
│   ├── chromeTranslator.ts    # Chrome 设备端翻译实现
│   └── languages.ts           # ⭐ BCP-47 ↔ Translator API 语言代码的归一化
├── x/                         # X 站点的适配层
│   ├── selectors.ts           # ⭐ 所有选择器的「降级链」，X 改版只改这里
│   ├── extract.ts             # 抽正文（含 emoji / 引用帖）、作者、status id
│   └── timeline.ts            # 帖子发现、几何定位、滚动、虚拟列表适配
├── lang/
│   ├── detect.ts              # 三层语种识别
│   └── cld.ts                 # chrome.i18n.detectLanguage 的兼容封装
├── tts/                       # 朗读层
│   ├── providers/             # ⭐ 云语音服务商插件目录
│   │   ├── types.ts           # 接入规范（凭据 / 音色 / 域名 / 怎么发请求）
│   │   ├── doubao.ts          # 豆包（火山引擎）
│   │   ├── openai.ts          # OpenAI
│   │   └── index.ts           # 注册表 —— 加服务商只需要动这里一行
│   ├── provider.ts            # 引擎接口（voiceFor / prefetch 由引擎各自实现）
│   ├── webSpeech.ts           # 系统语音（Web Speech API）
│   ├── cloudTts.ts            # 云语音统一实现（缓存 / 预取 / 播放）
│   ├── engineSwitch.ts        # ⭐ 引擎切换 + 失败自动降级
│   └── TtsSettingsPanel.tsx   # 按注册表渲染的设置面板
├── core/
│   ├── reader.ts              # ⭐ 朗读主控：定位 → 提取 → 识别 → 切句 → 朗读 → 推进
│   └── text.ts                # 按语言切句 + 长句二次切分
├── matches.ts                 # 内容脚本注入范围（dev 环境含 localhost）
├── settings.ts                # chrome.storage.sync 设置
└── types.ts                   # 跨模块共享类型
```

控制流：

```
点「开始」
   ↓
锚线上找帖子 ──→ 滚动过去（自己算偏移，绕开 X 的 sticky header）
   ↓                    ↘ 并行预取后续帖子的文本
抽取正文 → 三层语种识别 → 按语言切句 → 逐句朗读（逐词进度回传）
   ↓
读完 → 自动滚到下一帖 → 循环
   ↓
用户手动滚动 → 立刻让位，改为跟随锚线继续
```

---

## 几个关键的技术决策

### 1. 语种识别用三层，缺一不可

| 层 | 手段 | 覆盖 |
| --- | --- | --- |
| 1 | X 自己标在正文节点上的 `lang` 属性 | 最准，且免费 |
| 2 | 字符集判定（假名 / 谚文 / 汉字 / 西里尔 / 阿拉伯…） | 非拉丁语系几乎 100% 准 |
| 3 | `chrome.i18n.detectLanguage`（CLD2） | 只用来细分拉丁字母语言 |

顺序有讲究：**假名必须排在汉字之前**，否则所有日文都会被认成中文（含汉字的日文是已知局限，靠第 1 层兜住）。
第 3 层对短文本（< ~30 字符）经常返回 `isReliable: false`，所以只在百分比够高时才采信。
这个 API 在内容脚本里不一定可用，失败会自动转发给 background 再试一次。

### 2. X 是虚拟列表，不能一次性抓全部帖子

滚动时远端节点会被卸载。所以是"边走边抓"：滚一屏 → 用 `MutationObserver` 等新节点 → 再抽文本。
另外用**预取队列**提前缓存后面几条的文本，朗读不会卡顿。

### 3. 不能跟用户抢滚动条

只监听 `wheel` / `touchmove` / 方向键这类**真实输入事件**（不监听 `scroll`，因为程序化滚动也会触发）。
一旦用户动手，后续推进就从"DOM 里的下一条"切换成"从当前锚线重新定位"。

### 4. 长句必须切分

Chrome 的 `speechSynthesis` 在朗读很长的 utterance 时会莫名中断（历史上约 15 秒）。
所以：`Intl.Segmenter` 按语言切句 → 超过 160 字符再在标点/空格处二次切分 → 另加一个 9 秒的 keep-alive `pause/resume` 兜底。

### 5. 高亮不能改 X 的 DOM

X 是 React 管理的，往里插节点随时会被重渲染冲掉。
所以改用**自己 Shadow DOM 里的浮层**，每帧 rAF 跟随当前帖子的 `getBoundingClientRect()`——零 DOM 污染。

### 6. 两个容易踩的 WXT / 浏览器坑

- WXT 的 overlay 宿主**默认不设 z-index**，面板会被 X 顶栏盖住 → 必须显式 `zIndex: 2147483647`
- overlay 宿主 `pointer-events` 默认可点，且 `pointer-events: none` 会被子元素继承 →
  宿主设为 `none`，只有控制条本身设 `auto`，否则整个 x.com 会点不动

### 7. 无音色时不能永久卡死

系统缺少对应语种的语音包时，`speak()` 的 `onend` / `onerror` 可能永远不触发。
`webSpeech.ts` 里有一个按文本长度估算的超时看门狗，超时后跳过这一句继续。

### 8. i18n：两个必须知道的坑

界面文案走 Chrome 原生 `chrome.i18n`，`public/_locales/en`（默认）+ `zh_CN`。

**坑一：构建期配置不能传递依赖运行时代码。**
`wxt.config.ts` 要在 Node 里用 jiti 加载，而 jiti 解析不了 `#imports` / `@/`
这类构建期别名。所以服务商的域名被单独放在
[`providers/origins.ts`](src/tts/providers/origins.ts) —— **那个文件必须保持零依赖**。
一旦它（或它的依赖链）碰了 `@/i18n`，`wxt build` 和 `vitest` 会一起挂掉，
报的是一个和真实原因毫不相干的 `Cannot find module '#imports'`。

**坑二：服务商 spec 在模块加载时就把文案固化了。**
`providers/*.ts` 里 `name` / `summary` / 凭据 label 都是在模块顶层调用 `t()` 算好的，
那时任何 `beforeEach` 都还没跑。所以测试的 i18n mock **必须装在
[`test/setup.ts`](src/test/setup.ts) 的顶层**，只放 `beforeEach` 会让
spec 里那一批文案永远固化成 key —— 测试看起来在跑，其实什么都没验证。

加一门新语言：往 `public/_locales/<locale>/messages.json` 加一份完整翻译即可，
不需要改任何代码。漏翻由 [`src/i18n.test.ts`](src/i18n.test.ts) 拦住 ——
它会核对两种语言的 key 集合、空文案，以及 manifest 里 `__MSG_*__` 引用的 key。

---

## 权限说明（为什么只要这些）

```json
{
  "permissions": ["storage"],
  "host_permissions": ["*://x.com/*", "*://twitter.com/*"]
}
```

- 只要 `storage`：用来存偏好设置，以及（只存本机的）云语音 API Key
- 不申请 `<all_urls>`，不申请 `tabs`，不申请 `tts`（Web Speech API 不需要权限）
- **默认不联网**：系统语音 + 设备端翻译都在本机完成
- 云语音的域名走 `optional_host_permissions`，**只在你主动启用某家服务商时才申请** ——
  全新安装不碰任何第三方域名。完整的数据流说明见 [PRIVACY.md](PRIVACY.md)

---

## 已知局限

- **音色取决于操作系统**。macOS 自带的语言比较全；Windows 需要在系统设置里装对应的语音包，否则某些语种只能用默认音色（插件会在 popup 里提示）。
- **整句都是汉字的日文会被判成中文**（第 1 层的 `lang` 属性通常能兜住）。
- **X 会改版**。改版后如果失效，只需要更新 `src/x/selectors.ts` 里的降级链。
- **只朗读文字**。图片、视频内容不处理（P1 范围外）。
- **"Show more" 折叠的长帖只读可见部分**，不会自动展开。

---

## 发布到 Chrome Web Store

**代码层已经审计并清理完毕**：零远程代码、权限最小、无 MAIN world 注入、空闲不耗电、82 个测试。

**但还不能提交**，主要差两件事：

1. ⛔ **图标还是 WXT 的默认图标**（绿色拼图块），必须换成自己的设计
2. ⛔ **从没在真实的 x.com 上验证过** —— 开发期间所有测试都跑在 mock 页面上

完整的检查清单、商店表单要填什么、隐私声明要点、权限用途说明，
见 **[PUBLISHING.md](PUBLISHING.md)**。

---

## 下一步（P2+）

- [x] **机器可用性已验证**：设备端翻译可用，且内容脚本的 isolated world 里 `Translator` 可见
- [x] `translationProvider` 接口 + `readingLang` 设置 + 语言包下载进度 UI
- [x] **翻译预取**：朗读第 N 条时就把后面 2 条翻好，否则每条之间都会卡一次翻译延迟
- [x] 翻译结果缓存：按原文去重，转推和重复帖不会重翻
- [ ] **在真实 x.com 上验证**（见 [PUBLISHING.md](PUBLISHING.md)）—— 上线前唯一可能推翻一切的风险
- [ ] `LlmTranslateProvider`：自备 Key，社媒文本（俚语 / 反讽 / 梗）的译文质量明显更好
- [ ] 逐词高亮（`onboundary` 已在回传，需要渲染到浮层上）
- [ ] 跳过规则细化：转推 / 回复 / 指定关键词 / 指定用户
- [ ] 云 TTS 引擎（Azure / OpenAI / ElevenLabs）——`TtsProvider` 接口已经留好
- [ ] 时间线以外的场景：帖子详情页、列表、书签、搜索页
- [ ] 上架 Chrome Web Store（需要隐私说明：不采集数据、不加载远程代码）

---

## English

**ReadX** is a Chrome extension (Manifest V3) that turns your X (Twitter) timeline into an audio stream.

It **auto-scrolls to the next post**, **detects the post's language**, and **reads it aloud with a matching voice** — English in English, Japanese in Japanese, no configuration.

Built with **WXT + TypeScript + React + Tailwind CSS v4**, using the browser's built-in **Web Speech API** (free, offline, zero extra permissions).

```bash
npm install
npm run mock
npm run dev
npm run test
npm run build
```

| Command | What it does |
| --- | --- |
| `npm run mock` | Offline playground at http://localhost:5174 — no X login needed |
| `npm run dev` | Dev build with HMR, then open https://x.com/home |
| `npm run test` | 178 unit tests |
| `npm run build` | → `.output/chrome-mv3` |

**Language detection is a three-layer strategy:** X's own `lang` attribute on the post text → Unicode script detection (kana before Han, or Japanese gets misread as Chinese) → `chrome.i18n.detectLanguage` (CLD2) for Latin-script languages only.

**Why it doesn't fight your scrollbar:** it listens only to real input events (`wheel` / `touchmove` / arrow keys), never to `scroll` — programmatic scrolling fires that too. The moment you scroll, it yields and re-anchors to wherever you are.

`playground/fixtures/x-dom.js` is the single source of truth for X's DOM shape, shared by the offline playground page and the unit tests.
