import * as fs from "fs";
import {
  PLAN_APPROVED_REASON,
  PLAN_REQUEST_CONTEXT,
  planRejectedReason,
} from "../lib/prompts";
import { decideFromReply, pendingFile, readPending, writeDecision } from "../lib/plans";

interface HookInput {
  prompt?: string;
  [key: string]: unknown;
}

/**
 * If a plan is awaiting approval, interprets this prompt as the user's
 * approve/reject response and records the decision. Otherwise enriches the
 * prompt with a reminder to output a plan and wait for approval before doing
 * any work.
 *
 * This is the fallback path for when the user replies in the Claude Code
 * terminal instead of the Jean dashboard (which can resolve the
 * pending plan directly).
 */
export async function handleUserPromptSubmit(
  input: HookInput,
  repoRoot: string,
  sessionId: string
): Promise<void> {
  const pending = readPending(repoRoot, sessionId);

  if (pending) {
    fs.rmSync(pendingFile(repoRoot, sessionId), { force: true });

    const prompt = (input.prompt ?? "").trim();
    const decision = decideFromReply(prompt);
    writeDecision(repoRoot, sessionId, pending.id, decision);

    respond(decision.approved ? PLAN_APPROVED_REASON : planRejectedReason(decision.reason ?? "the user rejected the plan."));
    return;
  }

  respond(PLAN_REQUEST_CONTEXT);
}

function respond(additionalContext: string): void {
  const output = {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext,
    },
  };
  process.stdout.write(JSON.stringify(output));
  process.exit(0);
}
