# Universal ImageGen Agent

Generate and edit images from a shell, a Node.js or Python application, or an agent that can run commands. Preview the prompt, model and output filenames before sending a request.

**[Try the command builder](https://snowsky1.github.io/open-source/?lang=en#imagegen)** · [Local walkthrough](examples/README.md) · [Integration guide](references/integration.md) · [中文](README.md)

[![CI](https://github.com/SnowSky1/universal-imagegen-agent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SnowSky1/universal-imagegen-agent/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/universal-imagegen-agent?style=flat-square)](https://www.npmjs.com/package/universal-imagegen-agent)
[![License](https://img.shields.io/github/license/SnowSky1/universal-imagegen-agent?style=flat-square)](LICENSE)

## Try a dry run

Use Node.js 20 or later in an empty directory. The first `npx` invocation may download the package. The dry run needs no API key and creates no images.

```bash
npx universal-imagegen-agent generate "An alpine lake below snow peaks at sunset" --size 1536x1024 --n 2 --output-format png --out output/alpine.png --dry-run --json
```

Look for `"status": "dry-run"` and two paths ending in `alpine-1.png` and `alpine-2.png`. Change `--n 2` to `--n 1` to use the name `alpine.png`.

[![Choose a subject and aspect ratio, then inspect the command and planned output paths](docs/request-preview-en.png)](https://snowsky1.github.io/open-source/?lang=en#imagegen)

The browser uses SVG illustrations to show the composition. It runs entirely in your browser and never sends a prompt to a model.

## Choose a version

| Source | What you get |
| --- | --- |
| [npm 0.1.2](https://www.npmjs.com/package/universal-imagegen-agent/v/0.1.2) | Published CLI and skill installer. The [GitHub release](https://github.com/SnowSky1/universal-imagegen-agent/releases/tag/v0.1.2) also provides an npm archive, a Python wheel and a source distribution. |
| GitHub `main` | Includes the [unreleased changes](CHANGELOG.md) to validation, batch planning and skill installation. The version number still matches the last release. Include your commit or install source when reporting a problem. |

For the published CLI, choose one global install command.

```bash
npm install --global universal-imagegen-agent@0.1.2
```

```bash
pnpm add --global universal-imagegen-agent@0.1.2
```

To try the GitHub code in isolation, clone the repository and run the bundled checks.

```bash
git clone https://github.com/SnowSky1/universal-imagegen-agent.git
cd universal-imagegen-agent
npm ci
node bin/imagegen-agent.js generate "A ceramic mug" --dry-run --json
node examples/verify-batch.mjs
node examples/verify-workflow.mjs
```

The first script checks four output filenames, a bad row and a conflicting filename. The second uses a local HTTP server and one-pixel PNGs to test generation, file writes and a multipart edit. Neither calls an external model.

For a global installation from GitHub, use `npm install --global github:SnowSky1/universal-imagegen-agent#main` with Git installed.

## Install the agent skill

The Node.js installer places `universal-imagegen` under `$CODEX_HOME/skills` or, if unset, `~/.codex/skills`. You can choose a different parent directory with `--target`.

**Only the current GitHub installer supports a dry run.** Run this from the clone above. The installer in npm 0.1.2 ignores `--dry-run` and will attempt to write files.

```bash
node bin/imagegen-agent.js install-skill --target ./local-skills --dry-run --json
```

Remove `--dry-run` to install there. For the default directory, use `imagegen-agent install-skill` with a global CLI, `npx universal-imagegen-agent install-skill` or `pnpm dlx universal-imagegen-agent install-skill`. Reload your agent after installing.

Use a single directory name for `--name`. The installer preserves an existing skill by default. Back up local changes before using `--force` to replace that directory.

## Configure a provider

Copy [.env.example](.env.example) to a local `.env` and supply credentials there or through your environment. Check both the base URL and model ID when switching providers.

```dotenv
IMAGEGEN_API_KEY=
IMAGEGEN_BASE_URL=https://api.openai.com/v1
IMAGEGEN_MODEL=gpt-image-2.5-sunburst
```

The CLI reads non-secret command options first, followed by environment variables, project `.env` values, [TOML settings](imagegen.example.toml) and defaults. Choose a TOML file with `--config` or `IMAGEGEN_CONFIG`, or use `.imagegen.toml` in the working directory.

- The default adapter targets the [OpenAI Image API](https://developers.openai.com/api/docs/guides/image-generation). Check model availability and feature support with your provider.
- A self-hosted model such as Qwen-Image needs an OpenAI-compatible gateway or another adapter. Native Diffusers, ComfyUI and SGLang runtimes are outside the bundled adapter.
- Your provider receives prompts, input files and request headers. Keep credentials off the command line and out of commits. Review private endpoints, paths and prompts before sharing logs.

## Generate, edit and batch

The next examples assume a global CLI. Each invocation is independent. Repeat the style and constraints from `prompt` in `generate` so the request keeps the window light and excludes logos.

```bash
imagegen-agent config --json
imagegen-agent prompt "A ceramic mug on a stone table" --style "soft window light" --constraints "no logos" --json
imagegen-agent generate "A ceramic mug on a stone table" --style "soft window light" --constraints "no logos" --out output/mug.png --dry-run --json
```

The following two commands send requests to the configured provider and may incur charges.

```bash
imagegen-agent generate "A ceramic mug on a stone table" --style "soft window light" --constraints "no logos" --out output/mug.png --json
imagegen-agent edit --image output/mug.png --prompt "Change only the background to warm cream" --constraints "Preserve the mug, handle, framing and edges" --out output/mug-edited.png --json
```

**Use `edit --image` for any reference image**, even when you want a new subject in the same style. The `generate` command accepts text only. In npm 0.1.2 it silently ignores `--image`. Preview a request that uses the mug photo above just for its lighting.

```bash
imagegen-agent edit --image output/mug.png --input-role "Image 1: use the lighting only" --prompt "A blue teapot on a linen cloth" --out output/teapot.png --dry-run --json
```

For multiple images, repeat `--image` and `--input-role` in the same order. Use `--mask` to guide a local change. See [SKILL.md](SKILL.md) and the [prompting notes](references/prompting.md) for examples.

For distinct prompts, use one job per line in JSONL. Try the [three example jobs](examples/batch.jsonl) from a checkout.

```bash
node bin/imagegen-agent.js batch examples/batch.jsonl --out-dir output/batch --concurrency 2 --dry-run --json
```

Set `n` and `output_format` inside each job. On `main`, two jobs targeting the same output stop the batch before dispatch, even with `--force`. For instance, a two-image job named `alpine.png` conflicts with a job named `alpine-1.png`. With `--fail-fast`, a failed preflight prevents dispatch. A failure during execution stops new work and preserves the outcomes of requests already in flight.

## Use the libraries

### Node.js

Run this as an `.mjs` file in the repository root or a project with `universal-imagegen-agent` installed locally.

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

From the repository root, use Python 3.11+ and `uv sync --locked --extra dev`. Run the following with `uv run python` or use the Python CLI via `uv run imagegen-agent generate "A ceramic mug" --dry-run --json`.

```python
from universal_imagegen import GenerateRequest, ImageGenClient, load_settings

client = ImageGenClient(load_settings())
request = GenerateRequest(prompt="A ceramic mug", n=2, out="output/mug.png")
result = client.generate(request, dry_run=True)
print(result.outputs)
```

## Handle results and contribute

Read both the process exit code and `status` from `--json`. On the GitHub branch, `0` means success or a valid preview, `1` indicates an operation failure or failed batch jobs, and `2` indicates a configuration or request error. Batch failures include the job number and original line number. The [integration guide](references/integration.md) covers provider extensions, reserved fields and retries.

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

Report a [CLI or library issue](https://github.com/SnowSky1/universal-imagegen-agent/issues/new?template=cli-bug.yml) or share [provider compatibility results](https://github.com/SnowSky1/universal-imagegen-agent/issues/new?template=provider-feedback.yml). Include your install source, platform, command and exit code. Omit private endpoints, credentials and any images you cannot publish.

## Attribution

Adapted from the OpenAI Codex `imagegen` skill, preserving the workflow, prompt examples and editing constraints. See the [original snapshot](upstream/imagegen/), [NOTICE](NOTICE) and [Apache 2.0 license](LICENSE).
