import { execSync, spawn } from "child_process";
import * as fs from "fs";

const TERMINAL_CANDIDATES: Array<[string, string[]]> = [
  ["kitty", []],
  ["x-terminal-emulator", ["-e"]],
  ["gnome-terminal", ["--"]],
  ["konsole", ["-e"]],
  ["xfce4-terminal", ["-e"]],
  ["xterm", ["-e"]],
];

function commandExists(cmd: string): boolean {
  try {
    execSync(`command -v ${cmd}`, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/**
 * Best-effort attempt to run `command args...` inside a new terminal
 * emulator window. Returns the spawned process's PID if a terminal emulator
 * was found and a launch was attempted, or null if none are available.
 *
 * If logFile is given, appends diagnostics (available emulators, the exact
 * command tried, env display vars, and the spawned process's error/exit
 * events) so launch failures can be debugged after the fact.
 */
export function launchInNewTerminal(
  command: string,
  args: string[],
  logFile?: string
): number | null {
  const log = (msg: string): void => {
    if (!logFile) return;
    try {
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${msg}\n`);
    } catch {
      // ignore logging failures
    }
  };

  const available = TERMINAL_CANDIDATES.map(([t]) => t).filter(commandExists);
  log(`available terminals: ${available.join(", ") || "(none)"}`);
  log(`DISPLAY=${process.env.DISPLAY ?? ""} WAYLAND_DISPLAY=${process.env.WAYLAND_DISPLAY ?? ""}`);

  for (const [terminal, prefixArgs] of TERMINAL_CANDIDATES) {
    if (!available.includes(terminal)) continue;

    const fullArgs = [...prefixArgs, command, ...args];
    log(`launching: ${terminal} ${fullArgs.join(" ")}`);

    const child = spawn(terminal, fullArgs, {
      detached: true,
      stdio: "ignore",
    });

    child.on("error", (err) => {
      log(`error from ${terminal}: ${err.message}`);
    });
    child.on("exit", (code, signal) => {
      log(`${terminal} exited with code=${code ?? "null"} signal=${signal ?? "null"}`);
    });

    child.unref();
    return child.pid ?? null;
  }

  log("no terminal emulator found");
  return null;
}

/**
 * Returns true if a process with the given PID is currently running.
 */
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
