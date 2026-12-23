import { basename, resolve } from "node:path";

import { ImageGenClient } from "./client.js";
import { loadSettings, publicSettings } from "./config.js";
import { ImageGenError, RequestError } from "./errors.js";
import { installSkill } from "./install-skill.js";
import { buildPrompt, readInputFile, readPrompt } from "./prompting.js";
import { VERSION } from "./version.js";

const CONFIG_OPTIONS = ["config", "base-url", "model", "output-dir"];
const PROMPT_OPTIONS = [
  "prompt-file",
  "input-role",
  "no-augment",
  "use-case",
  "asset-type",
  "scene",
  "subject",
  "style",
  "composition",
  "lighting",
  "palette",
  "materials",
  "text",
  "constraints",
  "avoid",
];
// These options already act as defaults for individual batch jobs.
const GENERATION_DEFAULTS = [
  "size",
  "quality",
  "background",
  "output-compression",
  "moderation",
];
const REQUEST_OPTIONS = [
  ...CONFIG_OPTIONS,
  ...PROMPT_OPTIONS,
  ...GENERATION_DEFAULTS,
  "out",
  "n",
  "output-format",
  "format",
  "extra-json",
  "force",
  "dry-run",
];
const COMMAND_OPTIONS = new Map([
  ["config", new Set(CONFIG_OPTIONS)],
  ["prompt", new Set(PROMPT_OPTIONS)],
  ["generate", new Set(REQUEST_OPTIONS)],
  ["edit", new Set([...REQUEST_OPTIONS, "prompt", "image", "mask", "input-fidelity"])],
  ["batch", new Set([
    "config", "base-url", "model", ...GENERATION_DEFAULTS,
    "out-dir", "concurrency", "force", "dry-run", "fail-fast",
  ])],
  ["install-skill", new Set(["target", "name", "force", "dry-run"])],
]);
const MULTI_OPTIONS = new Set(["image", "input-role"]);
const FLAG_OPTIONS = new Set([
  "json",
  "dry-run",
  "force",
  "no-augment",
  "fail-fast",
  "help",
]);

function camel(value) {
  return value.replace(/-([a-z])/gu, (_, character) => character.toUpperCase());
}

function parseArguments(command, tokens) {
  const allowed = COMMAND_OPTIONS.get(command);
  if (!allowed) throw new RequestError(`Unknown command: ${command}`);
  const options = {};
  const positionals = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === "-h") {
      options.help = true;
      continue;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const equal = token.indexOf("=");
    const rawName = token.slice(2, equal >= 0 ? equal : undefined);
    if (rawName !== "json" && rawName !== "help" && !allowed.has(rawName)) {
      throw new RequestError(`Unknown option for ${command}: --${rawName}`);
    }
    const name = rawName === "format" ? "outputFormat" : camel(rawName);
    if (FLAG_OPTIONS.has(rawName)) {
      if (equal >= 0) {
        throw new RequestError(`--${rawName} does not accept a value.`);
      }
      options[name] = true;
      continue;
    }
    const value =
      equal >= 0
        ? token.slice(equal + 1)
        : tokens[index + 1] && !tokens[index + 1].startsWith("--")
          ? tokens[++index]
          : undefined;
    if (value === undefined) {
      throw new RequestError(`--${rawName} requires a value.`);
    }
    if (MULTI_OPTIONS.has(rawName)) {
      options[name] ||= [];
      options[name].push(value);
    } else {
      options[name] = value;
    }
  }
  const limit = ["prompt", "generate", "batch"].includes(command) ? 1 : 0;
  if (!options.help && positionals.length > limit) {
    throw new RequestError(
      `Unexpected positional argument for ${command}. Quote prompts or paths that contain spaces.`,
    );
  }
  return { options, positionals };
}

function promptSpec(options) {
  return {
    useCase: options.useCase,
    assetType: options.assetType,
    inputImages: options.inputRole || [],
    scene: options.scene,
    subject: options.subject,
    style: options.style,
    composition: options.composition,
    lighting: options.lighting,
    palette: options.palette,
    materials: options.materials,
    text: options.text,
    constraints: options.constraints,
    avoid: options.avoid,
  };
}

function parseJsonObject(raw, name) {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    if (!value || Array.isArray(value) || typeof value !== "object") {
      throw new Error("expected an object");
    }
    return value;
  } catch (error) {
    throw new RequestError(`${name} must be a JSON object: ${error.message}`);
  }
}

function integer(raw, fallback, name) {
  if (raw === undefined) return fallback;
  const value = typeof raw === "string" && /^[+-]?\d+$/u.test(raw.trim())
    ? Number(raw)
    : raw;
  if (!Number.isInteger(value)) {
    throw new RequestError(`${name} must be an integer.`);
  }
  return value;
}

async function settingsFrom(options) {
  return loadSettings({
    configPath: options.config,
    overrides: {
      baseUrl: options.baseUrl,
      model: options.model,
      outputDir: options.outputDir,
    },
  });
}

function generateRequest(options, prompt, overrides = {}) {
  return {
    prompt,
    out: overrides.out || options.out,
    promptSpec: overrides.promptSpec || promptSpec(options),
    augmentPrompt: overrides.augment ?? !options.noAugment,
    model: overrides.model || options.model,
    n: integer(overrides.n ?? options.n, 1, "n"),
    size: overrides.size || options.size,
    quality: overrides.quality || options.quality,
    background: overrides.background || options.background,
    outputFormat: overrides.outputFormat || options.outputFormat,
    outputCompression:
      overrides.outputCompression ??
      (options.outputCompression === undefined
        ? undefined
        : integer(options.outputCompression, undefined, "output_compression")),
    moderation: overrides.moderation || options.moderation,
    extraBody:
      overrides.extraBody ?? parseJsonObject(options.extraJson, "--extra-json"),
    force: overrides.force ?? Boolean(options.force),
  };
}

function humanResult(result) {
  const lines = [
    `Status: ${result.status}`,
    `Operation: ${result.operation}`,
  ];
  if (result.operation === "install-skill") {
    lines.push(`Destination: ${result.destination}`);
    if (result.restart_required) {
      lines.push("Restart or reload your agent to use the skill.");
    }
    return lines.join("\n");
  }
  if (result.operation === "batch") {
    const { jobs, results, failures } = result;
    const skipped = jobs - results.length - failures.length;
    lines.push(
      `Jobs: ${jobs} (${results.length} succeeded, ${failures.length} failed, ${skipped} skipped)`,
    );
    for (const job of results) {
      for (const output of job.outputs) lines.push(`Output: ${output}`);
    }
    for (const failure of failures) {
      lines.push(
        `Job ${failure.job} (line ${failure.line}): ${failure.error_type}: ${failure.error}`,
      );
    }
    return lines.join("\n");
  }
  lines.push(`Provider: ${result.provider}`, `Model: ${result.model}`);
  for (const output of result.outputs) lines.push(`Output: ${output}`);
  if (result.elapsed_seconds !== null && result.elapsed_seconds !== undefined) {
    lines.push(`Elapsed: ${result.elapsed_seconds.toFixed(3)}s`);
  }
  return lines.join("\n");
}

function emit(payload, jsonOutput = false) {
  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  if (payload.operation) {
    console.log(humanResult(payload));
    return;
  }
  console.log(JSON.stringify(payload, null, 2));
}

function help() {
  return `Universal ImageGen Agent ${VERSION}

Usage:
  imagegen-agent config [options]
  imagegen-agent prompt <request> [options]
  imagegen-agent generate <request> [options]
  imagegen-agent edit --image <path> --prompt <request> [options]
  imagegen-agent batch <jobs.jsonl> --out-dir <directory> [options]
  imagegen-agent install-skill [--target <skills-directory>] [--force] [--dry-run]

Examples:
  imagegen-agent config --json
  imagegen-agent generate "A ceramic mug" --dry-run --json
  imagegen-agent edit --image input.png --prompt "Change only the background"
  imagegen-agent install-skill

Run through npm/pnpm without installing:
  npx universal-imagegen-agent generate "A ceramic mug" --dry-run --json
  pnpm dlx universal-imagegen-agent install-skill
`;
}

async function readBatch(path) {
  const jobs = [];
  const lines = (await readInputFile(path, "Batch input")).split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith("#")) continue;
    let job;
    try {
      job = JSON.parse(line);
    } catch (error) {
      throw new RequestError(
        `Invalid JSON on line ${index + 1}: ${error.message}`,
      );
    }
    if (typeof job === "string") job = { prompt: job };
    if (!job || typeof job.prompt !== "string" || !job.prompt.trim()) {
      throw new RequestError(`Batch line ${index + 1} must contain a prompt.`);
    }
    jobs.push({ ...job, line: index + 1 });
  }
  if (!jobs.length) throw new RequestError("Batch input contains no jobs.");
  if (jobs.length > 500) {
    throw new RequestError("Batch input exceeds the 500-job limit.");
  }
  return jobs;
}

function slugify(value) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-+|-+$/gu, "")
      .slice(0, 48) || "job"
  );
}

function jobPromptSpec(job) {
  const fields = job.fields ?? {};
  if (typeof fields !== "object" || Array.isArray(fields)) {
    throw new RequestError(`Batch line ${job.line}: fields must be an object.`);
  }
  const value = (name) => job[name] ?? fields[name];
  let roles = value("input_images") ?? value("input_roles") ?? [];
  if (typeof roles === "string") roles = [roles];
  if (!Array.isArray(roles)) {
    throw new RequestError(
      `Batch line ${job.line}: input_images must be a string or list.`,
    );
  }
  return {
    useCase: value("use_case"),
    assetType: value("asset_type"),
    inputImages: roles.map(String),
    scene: value("scene"),
    subject: value("subject"),
    style: value("style"),
    composition: value("composition"),
    lighting: value("lighting"),
    palette: value("palette"),
    materials: value("materials"),
    text: value("text"),
    constraints: value("constraints"),
    avoid: value("avoid") ?? value("negative"),
  };
}

function batchRequest(job, index, options, settings) {
  for (const name of ["force", "augment"]) {
    if (job[name] !== undefined && typeof job[name] !== "boolean") {
      throw new RequestError(`${name} must be a boolean.`);
    }
  }
  if (job.out != null && typeof job.out !== "string") {
    throw new RequestError("out must be a filename.");
  }
  const format = String(
    job.output_format || job.format || settings.outputFormat,
  ).toLowerCase();
  const filename = job.out ||
    `${String(index + 1).padStart(3, "0")}-${slugify(job.prompt)}.${format}`;
  return generateRequest(options, job.prompt, {
    out: resolve(options.outDir, basename(filename)),
    promptSpec: jobPromptSpec(job),
    augment: job.augment !== false,
    model: job.model,
    n: integer(job.n, 1, "n"),
    size: job.size,
    quality: job.quality,
    background: job.background,
    outputFormat: format,
    outputCompression: job.output_compression,
    moderation: job.moderation,
    extraBody: job.extra_body ?? {},
    force: Boolean(options.force || job.force),
  });
}

async function runBatch(options, positional) {
  const input = positional[0];
  if (!input) throw new RequestError("batch requires a JSONL input file.");
  if (!options.outDir) throw new RequestError("batch requires --out-dir.");
  const settings = await settingsFrom(options);
  const jobs = await readBatch(input);
  const concurrency = integer(
    options.concurrency,
    settings.concurrency,
    "concurrency",
  );
  if (concurrency < 1 || concurrency > 25) {
    throw new RequestError("concurrency must be between 1 and 25.");
  }
  const results = Array(jobs.length);
  const failures = [];
  const pending = [];
  const outputLines = new Map();
  const client = new ImageGenClient(settings);
  let cursor = 0;
  let stopped = false;

  function recordFailure(index, error) {
    failures.push({
      job: index + 1,
      line: jobs[index].line,
      error: error.message,
      error_type: error.name,
    });
    if (options.failFast) stopped = true;
  }

  // Resolve variants before starting any paid requests, even with --force.
  for (const [index, job] of jobs.entries()) {
    let request;
    let preview;
    try {
      request = batchRequest(job, index, options, settings);
      preview = await client.generate(request, { dryRun: true });
    } catch (error) {
      if (!(error instanceof RequestError)) throw error;
      recordFailure(index, error);
      if (stopped) break;
      continue;
    }
    for (const output of preview.outputs) {
      const key = process.platform === "win32" ? output.toLowerCase() : output;
      if (outputLines.has(key)) {
        throw new RequestError(
          `Batch lines ${outputLines.get(key)} and ${job.line} target the same output: ${output}`,
        );
      }
      outputLines.set(key, job.line);
    }
    if (options.dryRun) results[index] = preview;
    else pending.push({ index, request });
  }

  async function worker() {
    while (!stopped && cursor < pending.length) {
      const { index, request } = pending[cursor++];
      try {
        results[index] = await client.generate(request);
      } catch (error) {
        recordFailure(index, error);
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()),
  );
  failures.sort((a, b) => a.job - b.job);
  return {
    status: failures.length
      ? "partial"
      : options.dryRun
        ? "dry-run"
        : "ok",
    operation: "batch",
    jobs: jobs.length,
    results: results.filter(Boolean),
    failures,
    exitCode: failures.length ? 1 : 0,
  };
}

async function dispatch(command, options, positional) {
  if (options.help) {
    console.log(help());
    return 0;
  }
  if (command === "config") {
    emit(
      {
        status: "ok",
        configuration: publicSettings(await settingsFrom(options)),
      },
      options.json,
    );
    return 0;
  }
  if (command === "prompt") {
    const prompt = await readPrompt(positional[0], options.promptFile);
    const result = buildPrompt(prompt, promptSpec(options), !options.noAugment);
    emit({ status: "ok", prompt: result }, options.json);
    return 0;
  }
  if (command === "generate") {
    const prompt = await readPrompt(positional[0], options.promptFile);
    const result = await new ImageGenClient(
      await settingsFrom(options),
    ).generate(generateRequest(options, prompt), {
      dryRun: Boolean(options.dryRun),
    });
    emit(result, options.json);
    return 0;
  }
  if (command === "edit") {
    const prompt = await readPrompt(options.prompt, options.promptFile);
    const settings = await settingsFrom(options);
    const result = await new ImageGenClient(settings).edit(
      {
        ...generateRequest(options, prompt),
        images: options.image || [],
        mask: options.mask,
        inputFidelity: options.inputFidelity,
      },
      { dryRun: Boolean(options.dryRun) },
    );
    emit(result, options.json);
    return 0;
  }
  if (command === "batch") {
    const result = await runBatch(options, positional);
    const exitCode = result.exitCode;
    delete result.exitCode;
    emit(result, options.json);
    return exitCode;
  }
  if (command === "install-skill") {
    const dryRun = Boolean(options.dryRun);
    const destination = await installSkill({
      target: options.target,
      force: Boolean(options.force),
      dryRun,
      name: options.name,
    });
    emit(
      {
        status: dryRun ? "dry-run" : "ok",
        operation: "install-skill",
        destination,
        restart_required: !dryRun,
      },
      options.json,
    );
    return 0;
  }
  throw new RequestError(`Unknown command: ${command}`);
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(`imagegen-agent ${VERSION}`);
    return 0;
  }
  if (!argv.length || ["help", "--help", "-h"].includes(argv[0])) {
    console.log(help());
    return 0;
  }
  const jsonOutput = argv.includes("--json");
  try {
    const command = argv[0];
    const { options, positionals } = parseArguments(command, argv.slice(1));
    return await dispatch(command, options, positionals);
  } catch (error) {
    const expected = error instanceof ImageGenError;
    const exitCode = expected ? error.exitCode : 1;
    if (jsonOutput) {
      console.log(
        JSON.stringify(
          {
            status: "error",
            error: error.message,
            error_type: error.name,
            exit_code: exitCode,
          },
          null,
          2,
        ),
      );
    } else {
      console.error(`Error: ${error.message}`);
    }
    return exitCode;
  }
}
