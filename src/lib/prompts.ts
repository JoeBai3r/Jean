const TAG = "[jean]";

// Placeholder enrichment text. The real prompt/schema wording is TBD and
// will be refined separately from the hook plumbing built here.
export const PLAN_REQUEST_CONTEXT =
  `${TAG} Before making any changes, output your plan as JSON matching the ` +
  `schema in the "## jean" section of CLAUDE.md, then output ` +
  `AWAITING_APPROVAL on its own line and stop. Do not write code or run ` +
  `commands until you receive PLAN_APPROVED. (placeholder enrichment)`;

export const PLAN_APPROVED_REASON =
  `${TAG} PLAN_APPROVED. Proceed to implement the plan exactly as written. ` +
  `Do not re-output the plan JSON.`;

export function planRejectedReason(reason: string): string {
  return (
    `${TAG} PLAN_REJECTED: ${reason} Revise the plan, output the updated ` +
    `JSON, then output AWAITING_APPROVAL again and wait.`
  );
}

export const PLAN_READY_REASON =
  `${TAG} A plan is awaiting approval. It is shown in the Jean ` +
  `dashboard window. Do not print the plan or its JSON again here. Tell the ` +
  `user the plan is ready for review in the dashboard, then stop and wait ` +
  `for their reply ("approve" to proceed, or describe what to change).`;
