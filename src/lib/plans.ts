import * as fs from "fs";
import * as path from "path";
import { Plan, PlanSchema } from "../schema";

export interface PlanDecision {
  approved: boolean;
  reason?: string;
  decided_at: string;
}

export interface PlanRecord {
  id: string;
  plan: Plan;
  decision: PlanDecision | null;
}

/**
 * Plans are scoped per Claude session (sessionId), so a freshly started
 * Claude instance never sees plan history from a different session in the
 * same repo — only `--resume`-ing a session reuses its history.
 */
export function plansDir(repoRoot: string, sessionId: string): string {
  return path.join(repoRoot, ".jean", "plans", sessionId);
}

export function planFile(repoRoot: string, sessionId: string, id: string): string {
  return path.join(plansDir(repoRoot, sessionId), `${id}.json`);
}

export function decisionFile(repoRoot: string, sessionId: string, id: string): string {
  return path.join(plansDir(repoRoot, sessionId), `${id}.decision.json`);
}

export function pendingFile(repoRoot: string, sessionId: string): string {
  return path.join(plansDir(repoRoot, sessionId), "pending.json");
}

export function dashboardPidFile(repoRoot: string, sessionId: string): string {
  return path.join(plansDir(repoRoot, sessionId), "dashboard.pid");
}

export function transcriptCursorFile(repoRoot: string, sessionId: string): string {
  return path.join(plansDir(repoRoot, sessionId), "transcript.cursor.json");
}

/**
 * Returns the number of transcript lines already processed for the given
 * transcript path, or 0 if we have no cursor yet (e.g. a new session, or a
 * different transcript than the one we last saw).
 */
export function readTranscriptCursor(
  repoRoot: string,
  sessionId: string,
  transcriptPath: string
): number {
  const file = transcriptCursorFile(repoRoot, sessionId);
  if (!fs.existsSync(file)) return 0;

  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as {
      transcriptPath?: string;
      line?: number;
    };
    if (data.transcriptPath !== transcriptPath) return 0;
    return data.line ?? 0;
  } catch {
    return 0;
  }
}

export function writeTranscriptCursor(
  repoRoot: string,
  sessionId: string,
  transcriptPath: string,
  line: number
): void {
  fs.mkdirSync(plansDir(repoRoot, sessionId), { recursive: true });
  fs.writeFileSync(
    transcriptCursorFile(repoRoot, sessionId),
    JSON.stringify({ transcriptPath, line }, null, 2)
  );
}

export function writeDecision(
  repoRoot: string,
  sessionId: string,
  id: string,
  decision: PlanDecision
): void {
  fs.writeFileSync(decisionFile(repoRoot, sessionId, id), JSON.stringify(decision, null, 2));
}

export function readDecision(repoRoot: string, sessionId: string, id: string): PlanDecision | null {
  const file = decisionFile(repoRoot, sessionId, id);
  if (!fs.existsSync(file)) return null;

  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as PlanDecision;
  } catch {
    return null;
  }
}

const APPROVAL_PATTERN = /^\s*(y|yes|approve|approved|lgtm|go ahead|proceed)\b/i;

/**
 * Interprets a free-text reply to a pending plan as an approve/reject
 * decision.
 */
export function decideFromReply(reply: string): PlanDecision {
  const trimmed = reply.trim();
  const approved = APPROVAL_PATTERN.test(trimmed);
  return {
    approved,
    reason: approved ? undefined : (trimmed || "the user rejected the plan."),
    decided_at: new Date().toISOString(),
  };
}

export function readPending(repoRoot: string, sessionId: string): { id: string; plan: Plan } | null {
  const file = pendingFile(repoRoot, sessionId);
  if (!fs.existsSync(file)) return null;

  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { id?: string; plan?: unknown };
    const parsed = PlanSchema.safeParse(data.plan);
    if (!parsed.success || !data.id) return null;
    return { id: data.id, plan: parsed.data };
  } catch {
    return null;
  }
}

/**
 * Lists all recorded plans for a session (newest first), each paired with
 * its decision (or null if still pending/never decided).
 */
export function listPlanRecords(repoRoot: string, sessionId: string): PlanRecord[] {
  const dir = plansDir(repoRoot, sessionId);
  if (!fs.existsSync(dir)) return [];

  const records: PlanRecord[] = [];
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    if (entry === "pending.json") continue;
    if (entry.endsWith(".decision.json")) continue;

    const id = entry.slice(0, -".json".length);

    let plan: unknown;
    try {
      plan = JSON.parse(fs.readFileSync(path.join(dir, entry), "utf8"));
    } catch {
      continue;
    }

    const parsed = PlanSchema.safeParse(plan);
    if (!parsed.success) continue;

    let decision: PlanDecision | null = null;
    const decFile = decisionFile(repoRoot, sessionId, id);
    if (fs.existsSync(decFile)) {
      try {
        decision = JSON.parse(fs.readFileSync(decFile, "utf8")) as PlanDecision;
      } catch {
        decision = null;
      }
    }

    records.push({ id, plan: parsed.data, decision });
  }

  records.sort((a, b) => Number(b.id) - Number(a.id));
  return records;
}

/**
 * Returns the most recently active session id for this repo (the one whose
 * plans directory was modified most recently), or null if none exist yet.
 */
export function latestSessionId(repoRoot: string): string | null {
  const dir = path.join(repoRoot, ".jean", "plans");
  if (!fs.existsSync(dir)) return null;

  let latest: { id: string; mtime: number } | null = null;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    const mtime = stat.mtimeMs;
    if (!latest || mtime > latest.mtime) {
      latest = { id: entry, mtime };
    }
  }

  return latest?.id ?? null;
}
