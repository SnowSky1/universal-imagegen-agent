import {
  access,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { RequestError } from "./errors.js";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function defaultSkillsRoot() {
  const home =
    process.env.CODEX_HOME ||
    process.env.HOME ||
    process.env.USERPROFILE;
  if (!home) {
    throw new RequestError(
      "Cannot determine the skill directory. Pass --target explicitly.",
    );
  }
  return process.env.CODEX_HOME
    ? join(process.env.CODEX_HOME, "skills")
    : join(home, ".codex", "skills");
}

export async function installSkill({
  target,
  force = false,
  dryRun = false,
  name = "universal-imagegen",
} = {}) {
  // A name selects one child directory. Only --target chooses its parent.
  if (typeof name !== "string" || !name || name !== name.trim() ||
      /[\\/:*?"<>|\x00-\x1f]/u.test(name) || name.endsWith(".")) {
    throw new RequestError("Use a single directory name for --name and a path for --target.");
  }
  const root = resolve(target || defaultSkillsRoot());
  const destination = join(root, name);
  const installed = await exists(destination);
  if (installed && !force) {
    throw new RequestError(
      `Skill already exists: ${destination} (use --force to replace it)`,
    );
  }
  if (dryRun) return destination;
  // Prepare every file before replacing a previous installation. Work on the
  // same volume so interrupted copies leave the original directory intact.
  await mkdir(root, { recursive: true });
  const staging = await mkdtemp(join(root, ".imagegen-install-"));
  const prepared = join(staging, "new");
  const previous = join(staging, "previous");
  let preserveBackup = false;
  try {
    await writeSkill(prepared);
    if (installed) await rename(destination, previous);
    try {
      await rename(prepared, destination);
    } catch (error) {
      if (installed) {
        try {
          await rename(previous, destination);
        } catch {
          preserveBackup = true;
          throw new Error(`Could not restore the previous skill. Recover it from ${previous}.`, { cause: error });
        }
      }
      throw error;
    }
    return destination;
  } finally {
    if (!preserveBackup) await rm(staging, { recursive: true, force: true });
  }
}

async function writeSkill(destination) {
  await mkdir(join(destination, "agents"), { recursive: true });
  await mkdir(join(destination, "references"), { recursive: true });
  await copyFile(
    join(packageRoot, "SKILL.md"),
    join(destination, "SKILL.md"),
  );
  await cp(join(packageRoot, "agents"), join(destination, "agents"), {
    recursive: true,
  });
  await cp(join(packageRoot, "references"), join(destination, "references"), {
    recursive: true,
  });

  const manifest = {
    installed_by: "universal-imagegen-agent",
    package_version: JSON.parse(
      await readFile(join(packageRoot, "package.json"), "utf8"),
    ).version,
    source: "https://github.com/SnowSky1/universal-imagegen-agent",
  };
  await writeFile(
    join(destination, ".installation.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}
