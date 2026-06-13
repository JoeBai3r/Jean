import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const CLAUDE_MD_BLOCK = `## jean
Before implementing any task, output your plan as JSON matching this schema exactly,
then output AWAITING_APPROVAL on its own line and stop.
Do not write any code or run any commands until you receive PLAN_APPROVED.

Schema:
{
  "task": string,
  "assumptions": string[],
  "steps": [{
    "id": string,
    "description": string,
    "action": "create" | "edit" | "delete" | "run",
    "file": string | null,
    "command": string | null,
    "depends_on": string[],
    "complexity": "low" | "medium" | "high"
  }],
  "files_untouched": string[],
  "questions": string[],
  "architecture": {
    "summary": string,
    "components": [{
      "id": string,
      "label": string,
      "type": "new" | "existing" | "external" | "removed",
      "description": string
    }],
    "relationships": [{
      "from": string,
      "to": string,
      "label": string,
      "type": "sync" | "async" | "data"
    }],
    "boundary": string
  } | null
}

Include "architecture" whenever the task involves a structural or
architectural change (new services, components, data flow, or
integrations). Set it to null for small, purely local changes (e.g. a
one-line bugfix) where a diagram would add no value.
`;

export interface HookEntry {
  type: string;
  command: string;
  timeout: number;
}

export interface HookMatcherGroup {
  matcher: string;
  hooks: HookEntry[];
}

export interface ClaudeSettings {
  hooks?: {
    [event: string]: HookMatcherGroup[] | undefined;
  };
  [key: string]: unknown;
}

export function interceptScriptPath(cwd: string): string {
  return path.join(cwd, ".jean", "hooks", "intercept.sh");
}

export function runInit(cwd: string): void {
  const created: string[] = [];

  const jeanDir = path.join(cwd, ".jean");
  const hooksDir = path.join(jeanDir, "hooks");
  const plansDir = path.join(jeanDir, "plans");

  for (const dir of [jeanDir, hooksDir, plansDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
      created.push(`${path.relative(cwd, dir)}/`);
    }
  }

  const config = {
    approval_mode: "confirm",
    file_threshold: 3,
    version: "0.1.0",
    repo_root: cwd,
  };
  const configFilePath = path.join(jeanDir, "config.json");
  fs.writeFileSync(configFilePath, JSON.stringify(config, null, 2) + "\n");
  created.push(path.relative(cwd, configFilePath));

  const claudeMdPath = path.join(cwd, "CLAUDE.md");
  let claudeMdContents = "";
  if (fs.existsSync(claudeMdPath)) {
    claudeMdContents = fs.readFileSync(claudeMdPath, "utf8");
  }
  const separator = claudeMdContents.length > 0 && !claudeMdContents.endsWith("\n\n")
    ? (claudeMdContents.endsWith("\n") ? "\n" : "\n\n")
    : "";
  fs.writeFileSync(claudeMdPath, claudeMdContents + separator + CLAUDE_MD_BLOCK);
  created.push(path.relative(cwd, claudeMdPath) + " (updated)");

  // dist/cli/init.js -> dist/hooks/index.js
  const packageDist = path.resolve(__dirname, "..");
  const hookDispatcherPath = path.join(packageDist, "hooks", "index.js");

  const interceptPath = interceptScriptPath(cwd);
  const interceptScript = `#!/bin/bash
exec node "${hookDispatcherPath}" "${cwd}"
`;
  fs.writeFileSync(interceptPath, interceptScript);
  fs.chmodSync(interceptPath, 0o755);
  created.push(path.relative(cwd, interceptPath));

  const settingsPath = path.join(os.homedir(), ".claude", "settings.json");
  const settingsDir = path.dirname(settingsPath);
  if (!fs.existsSync(settingsDir)) {
    fs.mkdirSync(settingsDir, { recursive: true });
  }

  let settings: ClaudeSettings = {};
  if (fs.existsSync(settingsPath)) {
    const raw = fs.readFileSync(settingsPath, "utf8").trim();
    settings = raw.length > 0 ? JSON.parse(raw) : {};
  }

  if (!settings.hooks) {
    settings.hooks = {};
  }

  registerHook(settings, "UserPromptSubmit", interceptPath, 30);
  registerHook(settings, "Stop", interceptPath, 600);

  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  created.push(`${path.relative(os.homedir(), settingsPath)} in $HOME (updated)`);

  console.log("Jean initialized successfully:\n");
  for (const item of created) {
    console.log(`  - ${item}`);
  }
  console.log("\nNext steps:");
  console.log("  Review .jean/config.json and CLAUDE.md, then start a Claude Code session.");
}

function registerHook(
  settings: ClaudeSettings,
  event: string,
  command: string,
  timeout: number
): void {
  const hooks = settings.hooks!;
  if (!hooks[event]) {
    hooks[event] = [];
  }

  const alreadyRegistered = hooks[event]!.some((entry) =>
    entry.hooks?.some((h) => h.command === command)
  );

  if (!alreadyRegistered) {
    hooks[event]!.push({
      matcher: "",
      hooks: [
        {
          type: "command",
          command,
          timeout,
        },
      ],
    });
  }
}
