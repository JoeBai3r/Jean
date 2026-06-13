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

export const ArchitectureComponentSchema = z.object({
  id: z.string(),
  label: z.string(),
  type: z.enum(["new", "existing", "external", "removed"]),
  description: z.string(),
});

export const ArchitectureRelationshipSchema = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string(),
  type: z.enum(["sync", "async", "data"]).optional(),
});

export const ArchitectureSchema = z.object({
  summary: z.string(),
  components: z.array(ArchitectureComponentSchema),
  relationships: z.array(ArchitectureRelationshipSchema),
  boundary: z.string(),
});

export const PlanSchema = z.object({
  task: z.string(),
  assumptions: z.array(z.string()),
  steps: z.array(PlanStepSchema),
  files_untouched: z.array(z.string()),
  questions: z.array(z.string()),
  architecture: ArchitectureSchema.nullable().optional(),
});

export type PlanStep = z.infer<typeof PlanStepSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type ArchitectureComponent = z.infer<typeof ArchitectureComponentSchema>;
export type ArchitectureRelationship = z.infer<typeof ArchitectureRelationshipSchema>;
export type Architecture = z.infer<typeof ArchitectureSchema>;
