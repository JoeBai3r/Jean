#!/usr/bin/env node
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { handleUserPromptSubmit } from "./user-prompt-submit";
import { handleStop } from "./stop";

interface HookInput {
  cwd?: string;
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  [key: string]: unknown;
}

/**
 * Derives a stable session id for scoping plan history. Prefers the hook's
 * own `session_id`, falling back to the transcript file's basename (the
 * transcript is named `<session_id>.jsonl`), then "default".
 */
function deriveSessionId(input: HookInput): string {
  if (input.session_id) return input.session_id;
  if (input.transcript_path) {
    return path.basename(input.transcript_path, ".jsonl");
  }
  return "default";
}

const DEBUG_LOG = path.join(os.homedir(), ".jean-debug.log");

function debugLog(msg: string): void {
  try {
    fs.appendFileSync(DEBUG_LOG, `[${new Date().toISOString()}] ${msg}\n`);
  } catch {
    // ignore logging failures
  }
}

function readStdin(): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
  });
}

async function main(): Promise<void> {
  // argv[2] is the absolute path to the repo this hook was installed for.
  // The hook only acts when the session's cwd matches that repo root —
  // sessions in other directories pass through untouched.
  const repoRoot = process.argv[2];
  const raw = await readStdin();

  let input: HookInput;
  try {
    input = JSON.parse(raw) as HookInput;
  } catch (err) {
    debugLog(`invoked repoRoot=${repoRoot} raw=${raw} JSON parse error: ${(err as Error).message}`);
    process.exit(0);
    return;
  }

  const sessionCwd = path.resolve(input.cwd ?? process.cwd());
  const repoRootResolved = repoRoot ? path.resolve(repoRoot) : undefined;
  const matched = !!repoRootResolved && repoRootResolved === sessionCwd;

  debugLog(
    `invoked repoRoot=${repoRoot} resolvedRepoRoot=${repoRootResolved} ` +
    `event=${input.hook_event_name} cwd=${input.cwd} sessionCwd=${sessionCwd} matched=${matched}`
  );

  if (!matched) {
    process.exit(0);
    return;
  }

  const sessionId = deriveSessionId(input);

  switch (input.hook_event_name) {
    case "UserPromptSubmit":
      await handleUserPromptSubmit(input, repoRoot, sessionId);
      break;
    case "Stop":
      await handleStop(input, repoRoot, sessionId);
      break;
    default:
      process.exit(0);
  }
}

main();
