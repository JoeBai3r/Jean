import * as fs from "fs";
import * as path from "path";
import { dashboardPidFile, plansDir } from "./plans";
import { isProcessRunning, launchInNewTerminal } from "./terminal";

/**
 * Launches the persistent dashboard TUI in a new terminal window if one
 * isn't already running for this Claude session, recording its PID so it
 * only ever gets started once per session.
 */
export function ensureDashboard(repoRoot: string, sessionId: string): void {
  const pidFile = dashboardPidFile(repoRoot, sessionId);

  if (fs.existsSync(pidFile)) {
    const existing = parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
    if (!isNaN(existing) && isProcessRunning(existing)) {
      return;
    }
  }

  const dashboardEntry = path.join(__dirname, "..", "tui", "dashboard-main.js");
  const logFile = path.join(plansDir(repoRoot, sessionId), "dashboard.launch.log");
  fs.mkdirSync(plansDir(repoRoot, sessionId), { recursive: true });
  const pid = launchInNewTerminal("node", [dashboardEntry, repoRoot, sessionId], logFile);

  if (pid !== null) {
    fs.writeFileSync(pidFile, String(pid));
  }
}
