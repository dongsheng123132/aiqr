# AIQR · 爱码

**Agent Ready QR** — 让二维码不仅能被手机识别，更能被 AI 理解。

今天的二维码里只有一个 URL。手机知道怎么打开它；GPT、Claude、豆包不知道这是什么东西、
有没有说明书、有没有可调用的能力——**而且它们解不开二维码**，那对 AI 来说就是块黑砖。

AIQR 只做两件查不到先例的事：**一层不解码二维码也能读懂的可见字幕**，
和**一组表达"这东西能被 Agent 怎样操作"的链接关系类型**。
文档格式用 RFC 9264 linkset，发现机制用 GS1-Conformant Resolver —— 都不重造。

```
┌─────────────────────┐
│      ███████        │   标准二维码 —— 微信、支付宝、工业扫码枪照旧
│      ██ QR ██        │
│      ███████        │
└─────────────────────┘
─────────────────────────
美的智能空调 KFR-35GW | 说明书+Agent   ← 摘要：零网络即可理解
https://id.gs1.org/01/06901010101010  ← 解析入口（GS1 Digital Link URI）
AIQR:0ATA-XJH3-YXYC-PCC5              ← 哨兵 + 可自我修复的标识符（有 GTIN 时可省）
```

- **整体规范 v0.2（草案）**：[`spec/aiqr-v0.2.md`](spec/aiqr-v0.2.md) ← §0 说明 v0.2 为什么把自己砍掉一半
- **识别字符串规范 v1.1**：[`spec/aiqr-id-v1.1.md`](spec/aiqr-id-v1.1.md) ← 已稳定
- **OCR 实测**：[`docs/ocr-measurement.md`](docs/ocr-measurement.md) ← 找到 1 个真实缺陷，推翻 2 条推理
- **核心假设的实测**：[`docs/decisive-test.md`](docs/decisive-test.md)
- **词汇表（已上线）**：<https://aiqr.cc/voc/> — 5 个词条，含 JSON-LD 与内容协商
- 许可：**CC0**。无需授权、无需注册、不依赖任何服务商（包括 `aiqr.cc`）。

## 状态

| 部分 | 状态 | 说明 |
|---|---|---|
| **识别字符串** | **v1.1 稳定** | 线格式冻结；v1.1 收紧了解析器（擦除上限 3→2） |
| 字幕块 + Agent 词汇表 | v0.2 草案 | v0.2 删掉了自造的 Manifest 与发现机制 |
| ~~Manifest / 发现~~ | **已删除** | 是 RFC 9264 linkset + GS1-Conformant Resolver 的重新发明 |

识别字符串的**数学性质**已穷举验证，**光学性质**已在真实 OCR 上实测（2,900+ 次识别）。
测量找到一个真实安全缺陷并修复，同时推翻了规范里的两条推理 ——
见 [`docs/ocr-measurement.md`](docs/ocr-measurement.md)。

仍未验证：`C` 在字符集里正确率只有 52%，数据说它该被移除，但样本量不足以决定补哪个符号
（[`spec/aiqr-id-v1.1.md`](spec/aiqr-id-v1.1.md) §12.1）；全部劣化都是合成的，
没有真实印刷 / 反光 / 曲面 / 遮挡。

整体核心假设（AI 读字幕而非解码二维码）只通过了单模型冒烟测试，跨模型复测尚未进行。

## 用法

```bash
npm install

# 生成一张 AIQR 标签
node bin/aiqr.mjs gen \
  --url "https://aiqr.cc/m/7F92A" \
  --summary "美的智能空调 KFR-35GW | 说明书+Agent" \
  --out label.png

# 从 URL 确定性派生标识符（无需注册表）
node bin/aiqr.mjs id https://aiqr.cc/m/7F92A        # → 0ATA-XJH3-YXYC-PCC5

# 校验 / 修复一个被 OCR 读错的标识符
node bin/aiqr.mjs id --verify "OATA-XJH3-YXYC-PCC5" # → 折叠 O→0，valid
node bin/aiqr.mjs id --verify "0ATA-XJH3-YXYC-PCCM" # → 定位并修复，标记 repaired

# 从视觉模型的输出里解析出标识符 / URL / 摘要
echo "AIQR: 0ATA-XJH3-YXYC-PCC5" | node bin/aiqr.mjs parse

# 校验一份 linkset（RFC 9264 + AIQR agent 关系类型）
node bin/aiqr.mjs validate examples/midea-ac.linkset.json

# 联网发现并校验（走 GS1-Conformant Resolver 的机制）
node bin/aiqr.mjs resolve https://id.gs1.org/01/09506000134352
```

所有子命令支持 `--json`。stdout 只出结果，stderr 只出日志，
退出码：`0` 成功 / `1` 失败 / `2` 用法错误 / `3` 网络失败。

## 自检

```bash
npm test                       # 符号层：穷举性质 + 二维码兼容性
npm run test:ocr               # 光学层：真实 OCR 混淆矩阵 + 端到端（需几分钟）
```

`test-id` 穷举验证识别字符串：单字符替换 100% 修复（20,480 例）、1–2 个不可读字符
100% 精确恢复、3 个以上一律拒绝、任意换位 100% 不误判（8,998 例）、
双字符替换 100% 拒绝（184,320 例穷举 + 代数证明）。

`selfcheck` 断言规范 §3.1：加了字幕的二维码，仍能被**独立解码器**（jsQR，不是我们用的编码器）
在 240px、JPEG q40、高斯模糊条件下解出原始 URL。

`ocr-confusion` 用 Tesseract 测真实光学表现，规范 §8.3 的数字由它产出。

> 这套自检抓到过四个真 bug：非整数模块尺寸导致的抗锯齿糊边（v5 以上二维码在 1024px
> 反而解不出来）、mod-32 校验位配偶数权重时漏检 5 种单字符错误、
> 2 位校验符会把 68% 的双字符错误"修"成另一个合法标识符、
> 以及**三擦除会吃光全部校验式，让"修复"变成必然成功的伪造**（端到端误解析的全部来源）。

## 与既有标准的关系

| 既有 | AIQR 的做法 |
|---|---|
| ISO/IEC 18004（QR） | 完全复用，一个比特都不改 |
| **GS1 Digital Link** | 二维码里直接放它的 URI |
| **GS1-Conformant Resolver** | 发现机制直接采用，不另立 |
| **RFC 9264 linkset** | 契约格式直接采用，不另立 |
| GS1 Web Vocabulary | 复用 `gs1:*`，只在它没有词的地方补 |
| **ISO 1073-2（OCR-B）** | 字幕字体用它 |
| MCP | 引用，不重造 |

AIQR 填的空缺只有一个：**从物理世界的一个点到一份 Agent 可消费的契约，
且这条路在二维码解不开的时候依然存在。**

## 一致性等级

| 等级 | 要求 | 供应商成本 |
|---|---|---|
| **L0 · Caption** | 只要字幕块 | 改一次标签设计。**不需要任何服务器** |
| **L1 · Linkset** | + URL 能解析出合法 linkset | 已有 GS1 resolver 的：零 |
| **L2 · Agent** | + `voc/action` 或 `voc/mcp` | 暴露真实能力 |

## 安全

二维码贴纸调包是现实攻击（停车场、餐桌点单、充电桩）。当扫码的一端从"打开网页的人"
变成"能执行动作的 Agent"，同一个攻击就升级为物理世界的提示词注入。

GS1 的标准解决的是"链接是否由品牌方授权"，不解决"Agent 会不会照着链接里的文字去执行"。
规范 §7 因此是规范性条款：linkset 全部内容 **MUST** 被当作数据而非指令；
`voc/action` / `voc/mcp` **MUST NOT** 在未获用户对该来源的明确授权时执行；
最终来源域名 **MUST** 对用户可见。

## 目录

```
spec/       规范 + 测试向量
src/        参考实现（aiqr-id / render / linkset / parse）
bin/        CLI
examples/   示例 linkset（GS1 关系 + AIQR agent 关系混排）
scripts/    自检、OCR 测量、决定性测试图生成
docs/       实测记录
out/        生成产物（不入库）
```

## 尚未做的

SDK、官网、Chrome 插件、MCP Server、Claude Skill —— 都刻意留到假设被跨模型验证之后。
在那之前写 SDK 是在给一个未经证实的接口做多语言封装。

还有两个待决：**词汇表命名空间**（`aiqr.cc` 是占位符），
以及**要不要直接向 GS1 提案**把 `mcp` / `action` 提进 GS1 Web Vocabulary ——
影响力比自建命名空间大得多，但周期长且要接受其治理。见规范 §9。
