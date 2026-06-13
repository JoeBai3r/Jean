import * as fs from "fs";
import { Plan } from "../schema";
import { extractPlan, getAssistantTextSince } from "../lib/transcript";
import { PLAN_APPROVED_REASON, PLAN_READY_REASON, planRejectedReason } from "../lib/prompts";
import {
  pendingFile,
  plansDir,
  planFile,
  PlanDecision,
  readDecision,
  readTranscriptCursor,
  writeTranscriptCursor,
} from "../lib/plans";
import { ensureDashboard } from "../lib/dashboard";

interface HookInput {
  transcript_path?: string;
  stop_hook_active?: boolean;
  [key: string]: unknown;
}

const TRANSCRIPT_RETRY_ATTEMPTS = 15;
const TRANSCRIPT_RETRY_DELAY_MS = 300;

// Wait for the dashboard to record a decision before falling back to
// PLAN_READY_REASON, staying comfortably under the hook's 600s timeout.
const DECISION_POLL_ATTEMPTS = 580;
const DECISION_POLL_DELAY_MS = 1000;

/**
 * Fires when Claude finishes a turn. If the response contains a plan JSON
 * matching PlanSchema, stores it as the pending plan and blocks the stop so
 * Claude prints a formatted summary and waits for the user's approve/reject
 * reply (handled by the UserPromptSubmit hook).
 */
export async function handleStop(input: HookInput, repoRoot: string, sessionId: string): Promise<void> {
  // Note: stop_hook_active is true for the continuation triggered by our own
  // "block" responses (e.g. PLAN_REJECTED). We still need to inspect that
  // continuation's output for a revised plan, so don't bail out on it —
  // extractPlan returning null for ordinary (non-plan) continuations is
  // enough to prevent loops.
  const transcriptPath = input.transcript_path;
  if (!transcriptPath) {
    process.exit(0);
    return;
  }

  // Only look at transcript content produced since the last time this hook
  // ran, so a stale plan from an earlier turn can't be mistaken for a
  // revised one. The transcript file may not yet contain the final assistant
  // message at the moment Stop fires, so retry briefly until a plan shows up.
  const sinceLine = readTranscriptCursor(repoRoot, sessionId, transcriptPath);
  const { plan, totalLines } = await findPlanWithRetry(transcriptPath, sinceLine);
  writeTranscriptCursor(repoRoot, sessionId, transcriptPath, totalLines);
  if (!plan) {
    process.exit(0);
    return;
  }

  const dir = plansDir(repoRoot, sessionId);
  fs.mkdirSync(dir, { recursive: true });

  const id = Date.now().toString();
  fs.writeFileSync(planFile(repoRoot, sessionId, id), JSON.stringify(plan, null, 2));
  fs.writeFileSync(pendingFile(repoRoot, sessionId), JSON.stringify({ id, plan }, null, 2));

  ensureDashboard(repoRoot, sessionId);

  // Give the user a chance to respond directly in the dashboard. If they do,
  // feed that decision back to Claude immediately so it can continue without
  // the user needing to type anything in this terminal.
  const decision = await waitForDecision(repoRoot, sessionId, id);
  if (decision) {
    fs.rmSync(pendingFile(repoRoot, sessionId), { force: true });
    process.stdout.write(JSON.stringify({
      decision: "block",
      reason: decision.approved
        ? PLAN_APPROVED_REASON
        : planRejectedReason(decision.reason ?? "the user rejected the plan."),
    }));
    process.exit(0);
    return;
  }

  process.stdout.write(JSON.stringify({
    decision: "block",
    reason: PLAN_READY_REASON,
  }));
  process.exit(0);
}

async function waitForDecision(repoRoot: string, sessionId: string, id: string): Promise<PlanDecision | null> {
  for (let attempt = 0; attempt < DECISION_POLL_ATTEMPTS; attempt++) {
    const decision = readDecision(repoRoot, sessionId, id);
    if (decision) return decision;
    await sleep(DECISION_POLL_DELAY_MS);
  }
  return null;
}

async function findPlanWithRetry(
  transcriptPath: string,
  sinceLine: number
): Promise<{ plan: Plan | null; totalLines: number }> {
  let totalLines = sinceLine;
  for (let attempt = 0; attempt < TRANSCRIPT_RETRY_ATTEMPTS; attempt++) {
    const result = getAssistantTextSince(transcriptPath, sinceLine);
    totalLines = result.totalLines;
    if (result.text) {
      const plan = extractPlan(result.text);
      if (plan) return { plan, totalLines };
    }
    await sleep(TRANSCRIPT_RETRY_DELAY_MS);
  }
  return { plan: null, totalLines };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
