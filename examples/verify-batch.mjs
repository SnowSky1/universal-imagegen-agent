// Check the public batch example and its failure modes without a provider.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/imagegen-agent.js", import.meta.url));
const sample = await readFile(new URL("./batch.jsonl", import.meta.url), "utf8");
const workspace = await mkdtemp(join(tmpdir(), "imagegen-example-"));

async function preview(contents, expectedCode, ...options) {
  await writeFile(join(workspace, "jobs.jsonl"), contents);
  const child = spawnSync(process.execPath, [
    cli, "batch", "jobs.jsonl", "--out-dir", "planned", "--dry-run", "--json", ...options,
  ], {
    cwd: workspace,
    encoding: "utf8",
    timeout: 15_000,
    env: { IMAGEGEN_MODEL: "example", IMAGEGEN_BASE_URL: "https://example.invalid/v1" },
  });
  assert.ifError(child.error);
  assert.equal(child.status, expectedCode, child.stdout || child.stderr);
  return JSON.parse(child.stdout);
}

try {
  const planned = await preview(sample, 0);
  assert.equal(planned.status, "dry-run");
  const outputs = planned.results.flatMap((job) => job.outputs.map((path) => basename(path)));
  assert.deepEqual(outputs, ["alpine-1.png", "alpine-2.png", "cup.png", "sail.png"]);

  const lastLine = (job) => sample.trimEnd() + "\n" + JSON.stringify(job) + "\n";
  const bad = await preview(lastLine({ prompt: "A fourth scene", n: 0 }), 1);
  assert.equal(bad.status, "partial");
  assert.equal(bad.failures[0].line, 4);

  const conflict = await preview(lastLine({ prompt: "A fourth scene", out: "alpine-1.png" }), 2, "--force");
  assert.equal(conflict.error_type, "RequestError");
  assert.match(conflict.error, /same output/u);
  await assert.rejects(access(join(workspace, "planned")), { code: "ENOENT" });
  console.log(JSON.stringify({
    status: "ok", jobs: planned.jobs, outputs, invalid_row: bad.failures[0].line,
    collision_rejected: true, images_written: 0,
  }, null, 2));
} finally {
  await rm(workspace, { recursive: true, force: true });
}
