import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/imagegen-agent.js", import.meta.url));
const cases = JSON.parse(
  await readFile(new URL("../test-fixtures/cli-inputs.json", import.meta.url), "utf8"),
);

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), "imagegen-cli-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "input.png"), "dry-run fixture");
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

test("skill installation reports its destination and restart instructions", async (t) => {
  const directory = await workspace(t);
  const result = run(directory, "install-skill", "--target", "skills");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(join(directory, "skills", "universal-imagegen")));
  assert.match(result.stdout, /restart/iu);
  assert.doesNotMatch(result.stdout, /undefined/u);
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
