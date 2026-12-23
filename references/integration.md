# Integrating the CLI with an agent

Use the CLI when your application can run commands and read JSON. This guide covers GitHub `main`. The [changelog](https://github.com/SnowSky1/universal-imagegen-agent/blob/main/CHANGELOG.md) identifies changes since npm 0.1.2.

## Inspect a request

Run commands in the intended working directory. Pass each flag, filename and quoted prompt as a separate argument.

```bash
imagegen-agent config --json
imagegen-agent prompt "A blue cup on a wooden table" --style "soft window light" --json
imagegen-agent generate "A blue cup on a wooden table" --style "soft window light" --out output/cup.png --dry-run --json
```

1. Check `configuration.provider`, `base_url`, `model` and `api_key_present`. Planning a request needs no credentials.
2. Review the final prompt and `outputs`. Pass the same prompt options to each command. `prompt` does not save state. Use `--prompt-file` for long UTF-8 prompts.
3. Remove `--dry-run` only when you intend to send a live request. Previews cannot confirm model access, feature support or charges.
4. Check the exit code, parse the complete JSON object and verify returned files before reporting success.

| Command | Purpose |
| --- | --- |
| `config` | Show resolved settings, header names and whether a credential is present. |
| `prompt` | Build the prompt locally. |
| `generate` | Request 1–10 variants from text. Use `--out` for a file or `--output-dir` for the default folder. |
| `edit` | Provide one or more images, including style references, and an optional mask. Describe image roles with `--input-role` in the order of `--image`. Each input must be nonempty and at most 50 MiB. |
| `batch` | Run up to 500 distinct generation jobs from JSONL. Requires `--out-dir`. |
| `install-skill` | Install the bundled skill with Node.js. `--target` selects the parent directory. |

To preview installation, use `node bin/imagegen-agent.js install-skill --target ./skills --dry-run --json` in a current checkout. **The installer in npm 0.1.2 ignores `--dry-run` and may write files.**

## Parse results

For normal invocations with `--json`, read a single JSON object from standard output. Help and version flags print plain text.

| Exit | Status | What to do |
| --- | --- | --- |
| `0` | `ok` or `dry-run` | Use `outputs` on image operations. Dry-run paths are plans. |
| `1` | `partial` | Inspect `results` and `failures` before retrying jobs. |
| `1` | `error` | Inspect the provider, network, response or output error. |
| `2` | `error` | Correct the configuration or request before retrying. |

For example, `imagegen-agent generate "A cup" --n 0 --dry-run --json` exits with code `2` and returns this object.

```json
{
  "status": "error",
  "error_type": "RequestError",
  "error": "n must be between 1 and 10.",
  "exit_code": 2
}
```

Handle interruption separately. Python can report exit code `130`. A terminated process may leave no JSON to parse.

## Plan batches before dispatch

Save one object per line as UTF-8 JSONL. This example works in both runtimes.

```jsonl
{"prompt":"An alpine lake at sunset","n":2,"out":"alpine.png","output_format":"png"}
{"prompt":"A cobalt blue ceramic cup","n":1,"out":"cup.webp","output_format":"webp"}
```

```bash
imagegen-agent batch jobs.jsonl --out-dir output/batch --concurrency 2 --dry-run --json
```

- Set `n` and `output_format` in each job. For portability, also set `size`, `quality` and other generation options on each row. Node.js accepts some additional batch defaults such as `--quality`.
- Blank lines and lines starting with `#` are skipped. A failure includes one-based `job` and original `line` numbers, `error_type` and `error`. Successful results follow input order.
- `alpine.png` with `n: 2` reserves `alpine-1.png` and `alpine-2.png`. If another job targets either path, the batch stops before sending requests. `--force` permits replacement of existing files and never resolves this conflict.
- A malformed file, missing prompt or batch-wide output collision fails the command. An invalid job option such as `n: 0` produces a `partial` result. By default, other valid jobs may run.
- With `--fail-fast`, a failed preflight prevents dispatch. A runtime failure stops new work and the CLI waits for in-flight requests. Skipped jobs have no result. Calculate the skipped count as `jobs - results.length - failures.length`.
- Concurrency ranges from 1 to 25. Start small when checking a new service. The [offline examples](https://github.com/SnowSky1/universal-imagegen-agent/tree/main/examples) exercise failures without a provider.

## Resolve settings

Non-secret CLI overrides take priority, followed by `IMAGEGEN_*` environment variables, the project `.env`, TOML and package defaults. Choose a TOML file with `--config` or `IMAGEGEN_CONFIG`. Otherwise the client looks for `.imagegen.toml` in the working directory.

Set `IMAGEGEN_API_KEY` or configure `provider.api_key_env` to name a local environment variable. `OPENAI_API_KEY` is a compatibility fallback. Configure additional HTTP headers with `IMAGEGEN_HEADERS_JSON`. Keep credentials out of commands and logs. Check the destination base URL before using a custom provider. Remove private URLs, prompts and absolute paths from shared reports.

## Connect a compatible endpoint

Node.js uses `fetch` and Python uses the OpenAI SDK. The adapter targets `/images/generations` for JSON and `/images/edits` for multipart requests, relative to the API base. The response must contain a `data` list with the requested number of images. Each item provides valid `b64_json` or an HTTP(S) `url`. The download limit is 100 MiB per image URL.

Pass provider extensions as a JSON object through `--extra-json`, JavaScript `extraBody`, Python `extra_body` or a batch job's `extra_body`. Use dedicated fields for `model`, `prompt`, `n`, `size`, `quality`, `background`, `output_format`, `output_compression` and `moderation`. Previews reserve `outputs`. Edits also reserve `image`, `images`, `mask` and `input_fidelity`.

Set `IMAGEGEN_TIMEOUT` in seconds and `IMAGEGEN_MAX_RETRIES` from 0 to 20. A provider may still complete work after a timeout. Before resending a live request, check provider status or usage records and the output directory. Set `IMAGEGEN_MAX_RETRIES=0` to disable automatic retries.
