import * as fs from "fs";
import { Plan, PlanSchema } from "../schema";

interface TranscriptContentBlock {
  type: string;
  text?: string;
}

interface TranscriptEntry {
  type?: string;
  message?: {
    role?: string;
    content?: TranscriptContentBlock[] | string;
  };
}

/**
 * Returns the text of the most recent assistant message in a Claude Code
 * transcript (JSONL format), or null if none is found.
 */
export function getLastAssistantText(transcriptPath: string): string | null {
  if (!fs.existsSync(transcriptPath)) {
    return null;
  }

  const lines = fs.readFileSync(transcriptPath, "utf8").trim().split("\n");

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;

    let entry: TranscriptEntry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.type !== "assistant" || !entry.message) continue;

    const content = entry.message.content;
    if (typeof content === "string") {
      return content;
    }
    if (Array.isArray(content)) {
      const text = content
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => block.text as string)
        .join("\n");
      if (text.length > 0) return text;
    }
  }

  return null;
}

/**
 * Returns the concatenated text of all assistant messages found after line
 * `sinceLine` in a Claude Code transcript (JSONL format), along with the
 * total number of lines currently in the file. Used to scope plan-extraction
 * to content produced since the last time we looked, so a stale plan from an
 * earlier turn can't be mistaken for a freshly revised one.
 */
export function getAssistantTextSince(
  transcriptPath: string,
  sinceLine: number
): { text: string; totalLines: number } {
  if (!fs.existsSync(transcriptPath)) {
    return { text: "", totalLines: sinceLine };
  }

  const lines = fs.readFileSync(transcriptPath, "utf8").trim().split("\n");
  const totalLines = lines.length;
  const texts: string[] = [];

  for (let i = sinceLine; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    let entry: TranscriptEntry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    if (entry.type !== "assistant" || !entry.message) continue;

    const content = entry.message.content;
    if (typeof content === "string") {
      if (content.length > 0) texts.push(content);
    } else if (Array.isArray(content)) {
      const text = content
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => block.text as string)
        .join("\n");
      if (text.length > 0) texts.push(text);
    }
  }

  return { text: texts.join("\n"), totalLines };
}

/**
 * Looks for a JSON object in the given text (fenced code blocks or the raw
 * text itself) that validates against PlanSchema. When the text spans
 * multiple turns concatenated together, candidates are checked from last to
 * first so the most recently written plan wins.
 */
export function extractPlan(text: string): Plan | null {
  const candidates = extractJsonCandidates(text);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const result = PlanSchema.safeParse(candidates[i]);
    if (result.success) {
      return result.data;
    }
  }
  return null;
}

function extractJsonCandidates(text: string): unknown[] {
  const candidates: unknown[] = [];

  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(text)) !== null) {
    tryParse(match[1], candidates);
  }

  tryParse(text.trim(), candidates);

  return candidates;
}

function tryParse(raw: string, out: unknown[]): void {
  try {
    out.push(JSON.parse(raw));
  } catch {
    // not JSON, ignore
  }
}
