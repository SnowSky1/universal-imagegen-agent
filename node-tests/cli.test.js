import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("../bin/imagegen-agent.js", import.meta.url));
const cases = JSON.parse(
  await readFile(new URL("../test-fixtures/cli-inputs.json", import.meta.url), "utf8"),
);
const configCases = JSON.parse(
  await readFile(new URL("../test-fixtures/config-inputs.json", import.meta.url), "utf8"),
);

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), "imagegen-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "input.png"), "dry-run fixture");
  await writeFile(join(directory, "empty.png"), "");
  await mkdir(join(directory, "folder.png"));
  await writeFile(join(directory, "invalid.txt"), Buffer.from([0xff, 0xff]));
  await writeFile(join(directory, "prompt.txt"), "\uFEFF白瓷杯");
  await writeFile(join(directory, "jobs.jsonl"), '\uFEFF{"prompt":"白瓷杯","out":"mug.png"}\n');
  return directory;
}

function run(cwd, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
    env: {
      IMAGEGEN_BASE_URL: "https://example.invalid/v1",
      IMAGEGEN_MODEL: "cli-test",
    },
  });
  assert.ifError(result.error);
  return result;
}

for (const scenario of cases) {
  test(`CLI reports a JSON request error for ${scenario.name}`, async (t) => {
    const result = run(await workspace(t), ...scenario.args, "--dry-run", "--json");
    assert.equal(result.status, 2, result.stdout || result.stderr);
    assert.equal(result.stderr, "");
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.status, "error");
    assert.equal(payload.error_type, "RequestError");
    assert.equal(payload.exit_code, 2);
    assert.ok(payload.error.toLowerCase().includes(scenario.contains.toLowerCase()), payload.error);
  });
}

for (const scenario of configCases) {
  test(`CLI reports a JSON configuration error for ${scenario.name}`, async (t) => {
    const directory = await workspace(t);
    if (scenario.toml) await writeFile(join(directory, ".imagegen.toml"), scenario.toml);
    const result = run(directory, "config", ...(scenario.args ?? []), "--json");
    assert.equal(result.status, 2, result.stdout || result.stderr);
    assert.equal(result.stderr, "");
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.error_type, "ConfigError");
    assert.equal(payload.exit_code, 2);
    assert.ok(payload.error.toLowerCase().includes(scenario.field), payload.error);
  });
}

test("UTF-8 BOM configuration is usable with a local endpoint", async (t) => {
  const directory = await workspace(t);
  await writeFile(join(directory, ".imagegen.toml"), '\uFEFF[defaults]\nquality = "high"');
  const result = run(directory, "config", "--base-url", "http://127.0.0.1:8000/v1/", "--json");
  assert.equal(result.status, 0, result.stderr);
  const { configuration } = JSON.parse(result.stdout);
  assert.equal(configuration.quality, "high");
  assert.equal(configuration.base_url, "http://127.0.0.1:8000/v1");
});

test("UTF-8 BOM files and provider-specific options survive dry-run", async (t) => {
  const directory = await workspace(t);
  const prompt = run(
    directory, "generate", "--prompt-file", "prompt.txt",
    "--extra-json", '{"seed":42}', "--dry-run", "--json",
  );
  assert.equal(prompt.status, 0, prompt.stderr);
  const payload = JSON.parse(prompt.stdout);
  assert.equal(payload.prompt, "Primary request: 白瓷杯");
  assert.equal(payload.request.seed, 42);
  const batch = run(directory, "batch", "jobs.jsonl", "--out-dir", "out", "--dry-run", "--json");
  assert.equal(batch.status, 0, batch.stderr);
  assert.equal(JSON.parse(batch.stdout).results[0].prompt, payload.prompt);
});

test("help cannot become a paid prompt and option aliases follow argument order", async (t) => {
  const directory = await workspace(t);
  const help = run(directory, "generate", "-h");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage:/u);
  const result = run(
    directory, "generate", "A mug", "--output-format", "png", "--format=webp",
    "--dry-run", "--json",
  );
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.request.output_format, "webp");
  assert.match(payload.outputs[0], /\.webp$/u);
  const batch = run(
    directory, "batch", "jobs.jsonl", "--out-dir", "out", "--quality", "high",
    "--dry-run", "--json",
  );
  assert.equal(batch.status, 0, batch.stderr);
  assert.equal(JSON.parse(batch.stdout).results[0].request.quality, "high");
});

test("skill installation reports its destination and restart instructions", async (t) => {
  const directory = await workspace(t);
  const result = run(directory, "install-skill", "--target", "skills");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(join(directory, "skills", "universal-imagegen")));
  assert.match(result.stdout, /restart/iu);
  assert.doesNotMatch(result.stdout, /undefined/u);
});

test("skill names select a single directory and keep Unicode names", async (t) => {
  const directory = await workspace(t);
  const args = ["install-skill", "--target", "skills", "--dry-run", "--json"];
  for (const name of ["", "two/parts", "two\\parts", "trailing.", " "]) {
    const result = run(directory, ...args, `--name=${name}`);
    assert.equal(result.status, 2, result.stdout);
    assert.match(JSON.parse(result.stdout).error, /single directory name/u);
  }
  const result = run(directory, ...args, "--name", "图片工具");
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).destination, join(directory, "skills", "图片工具"));
  await assert.rejects(access(join(directory, "skills")), { code: "ENOENT" });
});

test("forced skill updates replace only the chosen directory and leave no staging files", async (t) => {
  const directory = await workspace(t);
  const root = join(directory, "skills");
  await mkdir(join(root, "other"), { recursive: true });
  await mkdir(join(root, "demo"));
  await writeFile(join(root, "demo", "SKILL.md"), "old version");
  await writeFile(join(root, "other", "SKILL.md"), "unchanged");
  const result = run(directory, "install-skill", "--target", root, "--name", "demo", "--force", "--json");
  assert.equal(result.status, 0, result.stdout || result.stderr);
  assert.deepEqual((await readdir(root)).sort(), ["demo", "other"]);
  assert.equal(await readFile(join(root, "other", "SKILL.md"), "utf8"), "unchanged");
  assert.match(await readFile(join(root, "demo", "SKILL.md"), "utf8"), /universal-imagegen/u);
  await access(join(root, "demo", ".installation.json"));
});

test("skill dry-run never creates a missing parent or replaces an existing skill", async (t) => {
  const directory = await workspace(t);
  const parent = join(directory, "missing");
  const target = join(parent, "skills");
  const destination = join(target, "universal-imagegen");
  const args = ["install-skill", "--target", target, "--dry-run", "--json"];
  const expected = {
    status: "dry-run",
    operation: "install-skill",
    destination,
    restart_required: false,
  };
  const preview = run(directory, ...args);
  assert.equal(preview.status, 0);
  assert.deepEqual(JSON.parse(preview.stdout), expected);
  await assert.rejects(access(parent), { code: "ENOENT" });

  await mkdir(destination, { recursive: true });
  const marker = join(destination, "personal.txt");
  await writeFile(marker, "unchanged");
  const conflict = run(directory, ...args);
  assert.equal(conflict.status, 2);
  assert.match(JSON.parse(conflict.stdout).error, /already exists/u);
  const replacement = run(directory, ...args, "--force");
  assert.equal(replacement.status, 0);
  assert.deepEqual(JSON.parse(replacement.stdout), expected);
  assert.deepEqual(await readdir(destination), ["personal.txt"]);
  assert.equal(await readFile(marker, "utf8"), "unchanged");
});

test("human batch output shows paths, line numbers, and skipped jobs", async (t) => {
  const directory = await workspace(t);
  await writeFile(join(directory, "jobs.jsonl"), [
    "# jobs",
    '{"prompt":"A mug","out":"mug.png"}',
    '{"prompt":"A bowl","n":0}',
    '{"prompt":"A dish"}',
  ].join("\n"));
  const result = run(
    directory, "batch", "jobs.jsonl", "--out-dir", "out",
    "--concurrency", "1", "--fail-fast", "--dry-run",
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /1 succeeded, 1 failed, 1 skipped/u);
  assert.match(result.stdout, /mug\.png/u);
  assert.match(result.stdout, /Job 2 \(line 3\): RequestError: n must/u);
  assert.doesNotMatch(result.stdout, /undefined/u);
});

test("batch validates each job and keeps source order and line numbers", async (t) => {
  const directory = await workspace(t);
  const fixture = fileURLToPath(new URL("../test-fixtures/batch-inputs.jsonl", import.meta.url));
  const result = run(directory, "batch", fixture, "--out-dir", "out", "--dry-run", "--json");
  assert.equal(result.status, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.status, "partial");
  assert.equal(payload.jobs, 10);
  assert.deepEqual(payload.results.map((job) => job.outputs.length), [2, 1]);
  assert.equal(payload.results[0].request.seed, 42);
  assert.deepEqual(payload.failures.map((failure) => failure.line), [4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(payload.failures.every((failure) => failure.error_type === "RequestError"));
});

test("batch preflight prevents conflicting outputs and fail-fast stops new calls", async (t) => {
  const directory = await workspace(t);
  const calls = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const { prompt } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    calls.push(prompt);
    const fail = prompt.endsWith("fail");
    response.writeHead(fail ? 400 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify(
      fail ? { error: { message: "fixture error" } } : { data: [{ b64_json: "aW1hZ2U=" }] },
    ));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => new Promise((done) => server.close(done)));

  async function batch(lines, ...options) {
    await writeFile(join(directory, "jobs.jsonl"), lines.join("\n"));
    const args = [cli, "batch", "jobs.jsonl", "--out-dir", "out", "--json", ...options];
    const result = await promisify(execFile)(process.execPath, args, {
      cwd: directory,
      timeout: 10_000,
      env: {
        IMAGEGEN_API_KEY: "local-test-key",
        IMAGEGEN_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
        IMAGEGEN_MODEL: "cli-test",
      },
    }).catch((error) => error);
    assert.equal(result.stderr, "");
    return { code: result.code, payload: JSON.parse(result.stdout) };
  }

  const duplicate = await batch([
    "# Variants",
    '{"prompt":"Card","out":"card","n":2}',
    "",
    '{"prompt":"Other","out":"card-1.png"}',
  ], "--force");
  assert.equal(duplicate.code, 2);
  assert.match(duplicate.payload.error, /lines 2 and 4.*card-1\.png/u);
  assert.deepEqual(calls, []);

  const invalid = await batch(['"Valid"', '{"prompt":"Invalid","n":0}'], "--fail-fast");
  assert.equal(invalid.code, 1);
  assert.equal(invalid.payload.failures[0].line, 2);
  assert.deepEqual(calls, []);

  const live = await batch(['"OK"', '"fail"', '"skip"'], "--concurrency", "1", "--fail-fast");
  assert.equal(live.code, 1);
  assert.equal(live.payload.results.length, 1);
  assert.equal(live.payload.failures[0].error, "fixture error");
  assert.deepEqual(calls, ["Primary request: OK", "Primary request: fail"]);
});
