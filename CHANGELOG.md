# Changelog

## Unreleased

These changes are available on GitHub `main`. The published npm package and the
artifacts attached to the 0.1.2 release are unchanged.

- Reject misplaced options and unexpected positional arguments in Node.js.
  Quote a multiword prompt, pass edit inputs to `edit` and put batch counts
  and formats in each JSONL job.
- Check provider configuration, empty edit files, output paths and reserved
  request fields during a dry run. Provider extensions can no longer replace
  the planned model, prompt, image count or output settings.
- Detect overlapping batch filenames before dispatch, including numbered
  variants and runs with `--force`. Report failed jobs with original line
  numbers and preserve in-flight outcomes under `--fail-fast`.
- Reject malformed base64 and empty image downloads. Supply media types for
  PNG, JPEG and WebP edit uploads in Node.js.
- Preserve JSON output for argument errors, UTF-8 inputs and redirected
  Windows consoles. Resolve Python project output defaults against the
  supplied working directory.
- Add a write-free Node.js `install-skill --dry-run` and prepare replacements
  before moving an existing skill. **The 0.1.2 installer ignores this flag.**
- Exercise both installed CLI entry points, local generation and editing,
  and the [batch example](examples/README.md) in continuous integration.

## 0.1.2 — 2026-10-11

- Normalize both npm `bin` paths so npm publish does not remove the CLI entries.
- Retain the image-count validation fix, shared regression fixtures, and
  reproducible walkthrough introduced in 0.1.1.

## 0.1.1 — 2026-10-11

- Reject an explicit image count of zero in the Node.js generate and edit
  commands and JavaScript API. Previously `n=0` silently became `n=1`.
- Exercise the same image-count fixtures in the Node.js and Python CLIs:
  omitted values, zero, negative values, values above the limit, and both
  valid endpoints.
- Add a reproducible local generate/edit integration walkthrough, with
  clearly labeled fixture outputs and instructions for a real provider.

The default count remains one. Valid counts from one to ten are unchanged.
The Python CLI already rejected zero; its behavior is retained.

## 0.1.0 — 2026-09-26

- Initial npm release with Node.js and Python clients, configurable
  OpenAI-compatible providers, agent skill installation, and CI.
