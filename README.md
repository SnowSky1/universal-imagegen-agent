# Universal ImageGen Agent

把图像生成和编辑接入能运行命令的智能体。用一条命令检查提示词、画幅、张数和输出路径，再决定是否调用模型。可选 Node.js CLI、Python 客户端，或安装随附的 `universal-imagegen` 技能。

**[在线预览命令](https://snowsky1.github.io/open-source/#imagegen)** · [本地生成与编辑示例](examples/README.md) · [接入指南](references/integration.md) · [English](README.en.md)

[![CI](https://github.com/SnowSky1/universal-imagegen-agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SnowSky1/universal-imagegen-agent/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/universal-imagegen-agent?style=flat-square)](https://www.npmjs.com/package/universal-imagegen-agent)
[![License](https://img.shields.io/github/license/SnowSky1/universal-imagegen-agent?style=flat-square)](LICENSE)

## 先试一条命令

安装 Node.js 20 或更高版本后，在任意空目录运行以下命令。首次使用 npx 可能会下载软件包。`--dry-run` 不需要 API 密钥，不会调用生图服务或写入图片。

```bash
npx universal-imagegen-agent generate "An alpine lake below snow peaks at sunset" --size 1536x1024 --n 2 --output-format png --out output/alpine.png --dry-run --json
```

结果中的 `status` 应为 `dry-run`。`outputs` 列出两个计划路径，分别以 `alpine-1.png` 和 `alpine-2.png` 结尾。将 `--n 2` 改为 `--n 1` 后，文件名变为 `alpine.png`。

[![切换主题、比例与张数，预览将要执行的命令和文件名](docs/request-preview-zh.png)](https://snowsky1.github.io/open-source/#imagegen)

图中是浏览器里的 SVG 构图示意。它用来解释请求参数，不代表任何模型的出图效果。

## 选择版本

| 适用情形 | 获取方式 |
| --- | --- |
| 使用已发布版本 | [npm 0.1.2](https://www.npmjs.com/package/universal-imagegen-agent/v/0.1.2) 或 [GitHub Release](https://github.com/SnowSky1/universal-imagegen-agent/releases/tag/v0.1.2)，后者包含 npm 压缩包、Python wheel 和源码包。 |
| 使用本次修复 | 从 GitHub 的 `main` 分支安装。批处理重名检查、扩展参数校验和技能安装预览尚未发布到 npm，详见[更新记录](CHANGELOG.md)。 |

全局安装时选择适合自己的包管理器。

```bash
npm install --global universal-imagegen-agent@0.1.2
```

```bash
pnpm add --global universal-imagegen-agent@0.1.2
```

如果要用主分支的改动，建议先单独克隆验证，避免影响已安装的命令。

```bash
git clone https://github.com/SnowSky1/universal-imagegen-agent.git
cd universal-imagegen-agent
npm ci
node bin/imagegen-agent.js generate "A ceramic mug" --dry-run --json
node examples/verify-batch.mjs
node examples/verify-workflow.mjs
```

`verify-batch.mjs` 检查三项任务的四个文件名、错误行号与重名拒绝。`verify-workflow.mjs` 启动临时本地 HTTP 服务，用单像素 PNG 验证生成、落盘和 multipart 编辑上传。两个示例都不访问外部模型。

确认需要全局安装 GitHub 版时，可在已安装 Git 的机器上执行 `npm install --global github:SnowSky1/universal-imagegen-agent#main`。主分支保留上次发布的版本号，复现问题时请同时记录 `git rev-parse --short HEAD` 或安装来源。

## 把技能装到智能体

以下安装器由 Node.js 版提供。默认目录是 `$CODEX_HOME/skills/universal-imagegen`。未设置 `CODEX_HOME` 时使用 `~/.codex/skills/universal-imagegen`。

**只有新版主分支支持不落盘的安装预览。** 请在上面克隆的仓库中运行这条命令。npm 0.1.2 的安装器会忽略 `--dry-run`。

```bash
node bin/imagegen-agent.js install-skill --target ./local-skills --dry-run --json
```

确认目标目录后再实际安装。全局安装过 CLI 的用户可执行 `imagegen-agent install-skill`，也可以直接用 `npx universal-imagegen-agent install-skill` 或 `pnpm dlx universal-imagegen-agent install-skill`。完成后重启或重新加载智能体。

`--target` 指定技能父目录，`--name` 只接受单个目录名。默认保留已有同名技能。`--force` 会替换该目录内容，使用前请保留个人修改。

## 配置模型和服务

复制 [.env.example](.env.example) 为本机 `.env`，只在本机填写密钥。使用其他兼容服务时，请同时核对 API 地址和模型 ID。

```dotenv
IMAGEGEN_API_KEY=
IMAGEGEN_BASE_URL=https://api.openai.com/v1
IMAGEGEN_MODEL=gpt-image-2.5-sunburst
```

配置优先级依次为命令行非敏感选项、环境变量、项目 `.env`、[TOML 配置](imagegen.example.toml) 和内置默认值。TOML 可用 `--config`、`IMAGEGEN_CONFIG` 或默认文件 `.imagegen.toml` 指定。密钥通过环境变量提供。不要把密钥写进命令、提示词或提交记录。

- 默认服务采用 [OpenAI Image API](https://developers.openai.com/api/docs/guides/image-generation)。具体模型能否使用取决于服务商和账号权限。
- 自托管 Qwen-Image 等模型需要提供兼容接口的网关，或另写适配器。当前未内置原生 Diffusers、ComfyUI 或 SGLang 推理。
- 自定义服务会收到提示词、图片和请求头。`IMAGEGEN_HEADERS_JSON` 可配置额外请求头。分享 `config --json` 结果前仍要移除私有地址和本机路径。

## 生成、编辑与批处理

以下假设已安装 CLI。`prompt` 只预览本次提示词，下一条命令不会继承参数。要让杯子保持柔和的窗光且没有标志，请在 `generate` 中传入相同的风格和约束。

```bash
imagegen-agent config --json
imagegen-agent prompt "A ceramic mug on a stone table" --style "soft window light" --constraints "no logos" --json
imagegen-agent generate "A ceramic mug on a stone table" --style "soft window light" --constraints "no logos" --out output/mug.png --dry-run --json
```

接下来的两条命令会向配置的服务发送请求，可能产生费用。编辑时明确写出需要保留的主体、构图和细节。

```bash
imagegen-agent generate "A ceramic mug on a stone table" --style "soft window light" --constraints "no logos" --out output/mug.png --json
imagegen-agent edit --image output/mug.png --prompt "Change only the background to warm cream" --constraints "Preserve the mug, handle, framing and edges" --out output/mug-edited.png --json
```

**带参考图时用 `edit --image`**，即使只想借用风格来创作新图。`generate` 仅接收文本，npm 0.1.2 会忽略传给它的 `--image`。下面用刚才保存的杯子照片作为风格参考，预览一张新图的请求。

```bash
imagegen-agent edit --image output/mug.png --input-role "Image 1: use the lighting only" --prompt "A blue teapot on a linen cloth" --out output/teapot.png --dry-run --json
```

多张图片可按顺序重复指定 `--image` 和 `--input-role`，局部编辑可加 `--mask`。文件默认不会被覆盖。提示词写法见 [SKILL.md](SKILL.md) 与[提示词示例](references/prompting.md)。

处理多个不同任务时，每行写一个 JSON 对象。把张数 `n`、格式 `output_format` 和质量 `quality` 写进每行任务，便于在 Node.js 和 Python 间切换。在源码目录试用 [examples/batch.jsonl](examples/batch.jsonl)。

```bash
node bin/imagegen-agent.js batch examples/batch.jsonl --out-dir output/batch --concurrency 2 --dry-run --json
```

主分支会先展开每项任务的输出文件名。若 `alpine.png` 生成两张图片，另一行又指定 `alpine-1.png`，整批会在发送请求前停止。`--force` 不能解除同一批次的路径冲突。`--fail-fast` 遇到预检错误时不发送任务，运行中遇到错误时停止分发新任务，并保留已在途的结果。

## 程序接入

### Node.js

在源码仓库根目录或本地安装了 `universal-imagegen-agent` 的项目中，可在 `.mjs` 文件里运行以下代码。

```js
import { ImageGenClient, loadSettings } from "universal-imagegen-agent";

const client = new ImageGenClient(await loadSettings());
const result = await client.generate(
  { prompt: "A ceramic mug", n: 2, out: "output/mug.png" },
  { dryRun: true },
);
console.log(result.outputs);
```

### Python

在源码根目录使用 Python 3.11+ 和 uv 执行 `uv sync --locked --extra dev`。使用 `uv run python` 运行以下代码，或通过 `uv run imagegen-agent generate "A ceramic mug" --dry-run --json` 调用命令行。

```python
from universal_imagegen import GenerateRequest, ImageGenClient, load_settings

client = ImageGenClient(load_settings())
request = GenerateRequest(prompt="A ceramic mug", n=2, out="output/mug.png")
result = client.generate(request, dry_run=True)
print(result.outputs)
```

### 机器可读结果

`--json` 将结果或错误作为单个 JSON 对象写到标准输出。调用程序应同时读取退出码和 `status`。

| 退出码 | 含义 |
| --- | --- |
| `0` | 成功或预览通过 |
| `1` | 服务、网络、下载或写入失败，或批次中有任务失败。查看 `failures` 的任务序号和原始行号。 |
| `2` | 配置或输入无效，包括批次文件不存在和同批输出重名 |

主分支会拒绝用错子命令的选项、未加引号产生的多余参数、空的编辑输入和部分无效输出路径。例如，带输入图片时请用 `edit --image`，单张图的路径用 `--out`，批量任务的目录用 `--out-dir`。预览无法验证服务权限、剩余额度或所有文件系统写入条件。

`--extra-json`、JavaScript 的 `extraBody` 和 Python 的 `extra_body` 仅用于服务商扩展字段。请用专用选项设置模型、提示词、张数、尺寸和输出格式等标准字段。详见[接入约定](references/integration.md)。

## 验证与反馈

```bash
npm run check
npm test
node examples/verify-workflow.mjs
node examples/verify-batch.mjs
uv run ruff check .
uv run ruff format --check src tests
uv run pytest
uv build
```

遇到问题时，请按情况提交[客户端问题](https://github.com/SnowSky1/universal-imagegen-agent/issues/new?template=cli-bug.yml)或[服务商兼容性反馈](https://github.com/SnowSky1/universal-imagegen-agent/issues/new?template=provider-feedback.yml)。请提供安装来源、运行环境、脱敏命令和退出码，避免公开密钥、私有服务地址或未获许可的输入图片。

## 来源

从 OpenAI Codex 的 `imagegen` 技能独立改造，保留其工作流、提示词范例和编辑约束。未修改的原始快照在 [upstream/imagegen](upstream/imagegen/)，改造记录见 [NOTICE](NOTICE)，许可证为 [Apache 2.0](LICENSE)。
