import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { ClaudeSettings, interceptScriptPath } from "./init";

/**
 * Removes the "## jean" section that `jean init` appends to CLAUDE.md.
 * Matches by heading rather than exact string so it still works if the user
 * has lightly edited the surrounding file. Deletes CLAUDE.md entirely if
 * removing the section leaves it empty.
 */
function removeClaudeMdSection(claudeMdPath: string): boolean {
  if (!fs.existsSync(claudeMdPath)) return false;

  const lines = fs.readFileSync(claudeMdPath, "utf8").split("\n");
  const startIdx = lines.findIndex((l) => l.trim() === "## jean");
  if (startIdx === -1) return false;

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^##\s/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  lines.splice(startIdx, endIdx - startIdx);
  const remaining = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();

  if (remaining.length === 0) {
    fs.unlinkSync(claudeMdPath);
  } else {
    fs.writeFileSync(claudeMdPath, remaining + "\n");
  }
  return true;
}

/**
 * Removes any hooks in ~/.claude/settings.json that point at this repo's
 * .jean/hooks/intercept.sh, leaving hooks for other repos untouched.
 */
function removeRegisteredHooks(cwd: string): boolean {
  const settingsPath = path.join(os.homedir(), ".claude", "settings.json");
  if (!fs.existsSync(settingsPath)) return false;

  let settings: ClaudeSettings;
  try {
    const raw = fs.readFileSync(settingsPath, "utf8").trim();
    settings = raw.length > 0 ? JSON.parse(raw) : {};
  } catch {
    return false;
  }

  if (!settings.hooks) return false;

  const interceptPath = interceptScriptPath(cwd);
  let changed = false;

  for (const event of Object.keys(settings.hooks)) {
    const groups = settings.hooks[event] ?? [];
    const filtered = groups
      .map((group) => ({
        ...group,
        hooks: group.hooks.filter((h) => h.command !== interceptPath),
      }))
      .filter((group) => group.hooks.length > 0);

    if (filtered.length !== groups.length) {
      changed = true;
    } else {
      for (let i = 0; i < groups.length; i++) {
        if (filtered[i].hooks.length !== groups[i].hooks.length) {
          changed = true;
          break;
        }
      }
    }

    settings.hooks[event] = filtered;
  }

  if (changed) {
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  }
  return changed;
}

export function runRemove(cwd: string): void {
  const removed: string[] = [];

  const jeanDir = path.join(cwd, ".jean");
  if (fs.existsSync(jeanDir)) {
    fs.rmSync(jeanDir, { recursive: true, force: true });
    removed.push(".jean/");
  }

  const claudeMdPath = path.join(cwd, "CLAUDE.md");
  if (removeClaudeMdSection(claudeMdPath)) {
    removed.push(
      fs.existsSync(claudeMdPath) ? "CLAUDE.md (## jean section removed)" : "CLAUDE.md (removed, was empty)"
    );
  }

  if (removeRegisteredHooks(cwd)) {
    removed.push(`${path.relative(os.homedir(), path.join(os.homedir(), ".claude", "settings.json"))} in $HOME (hooks unregistered)`);
  }

  if (removed.length === 0) {
    console.log("Nothing to remove — Jean doesn't appear to be set up in this repo.");
    return;
  }

  console.log("Removed Jean from this repo:\n");
  for (const item of removed) {
    console.log(`  - ${item}`);
  }
}
