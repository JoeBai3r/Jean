import { z } from "zod";

export const PlanStepSchema = z.object({
  id: z.string(),
  description: z.string(),
  action: z.enum(["create", "edit", "delete", "run"]),
  file: z.string().nullable(),
  command: z.string().nullable(),
  depends_on: z.array(z.string()),
  complexity: z.enum(["low", "medium", "high"]),
});

export const PlanSchema = z.object({
  task: z.string(),
  assumptions: z.array(z.string()),
  steps: z.array(PlanStepSchema),
  files_untouched: z.array(z.string()),
  questions: z.array(z.string()),
});

export type PlanStep = z.infer<typeof PlanStepSchema>;
export type Plan = z.infer<typeof PlanSchema>;
