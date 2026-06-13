import React, { useEffect, useState } from "react";
import { Box, Text, useApp, useInput, useStdin, useStdout } from "ink";
import chalk from "chalk";
import {
  listPlanRecords,
  pendingFile,
  writeDecision,
  PlanDecision,
  PlanRecord,
} from "../lib/plans";
import { Architecture, ArchitectureComponent, PlanStep } from "../schema";
import * as fs from "fs";

interface DashboardProps {
  repoRoot: string;
  sessionId: string;
}

const POLL_INTERVAL_MS = 1000;
const WHEEL_SCROLL_LINES = 3;

// Theme — Claude-style purple accents on a standardized opaque blue
// background, so Jean looks the same regardless of the terminal's theme.
const PURPLE = "#b39dff";
const PURPLE_DIM = "#8b7fc7";
const TEXT = "#e8e9f5";
const MUTED = "#7d84ad";
const PENDING_COLOR = "#facc15";
const APPROVED_COLOR = "#4ade80";
const REJECTED_COLOR = "#f87171";
const RUN_COLOR = "#7dd3fc";
const BANNER_BG = "#2b3470";
const BG = "#10173a";

// Color coding for plan step actions — create/delete read as green/red
// diffs, edit as yellow, run as blue.
const ACTION_COLORS: Record<string, string> = {
  create: APPROVED_COLOR,
  edit: PENDING_COLOR,
  delete: REJECTED_COLOR,
  run: RUN_COLOR,
};

// Color coding for architecture component types.
const COMPONENT_TYPE_COLORS: Record<string, string> = {
  new: APPROVED_COLOR,
  existing: PURPLE_DIM,
  external: PENDING_COLOR,
  removed: REJECTED_COLOR,
};

const LOGO = [
  "     ██╗███████╗ █████╗ ███╗   ██╗",
  "     ██║██╔════╝██╔══██╗████╗  ██║",
  "     ██║█████╗  ███████║██╔██╗ ██║",
  "██   ██║██╔══╝  ██╔══██║██║╚██╗██║",
  "╚█████╔╝███████╗██║  ██║██║ ╚████║",
  " ╚════╝ ╚══════╝╚═╝  ╚═╝╚═╝  ╚═══╝",
];

const ANSI_RE = /\x1b\[[0-9;]*m/g;

function visibleLength(s: string): number {
  return s.replace(ANSI_RE, "").length;
}

function padEnd(s: string, width: number): string {
  const len = visibleLength(s);
  if (len >= width) return s;
  return s + " ".repeat(width - len);
}

/**
 * Converts a `#rrggbb` hex color to a 24-bit ANSI "set background" escape
 * sequence (no reset).
 */
function hexToAnsiBg(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `\x1b[48;2;${r};${g};${b}m`;
}

const BG_ON = hexToAnsiBg(BG);
const BG_OFF = "\x1b[49m";

/**
 * Pads a line to the full terminal width and paints it with the
 * standardized opaque background color, so Jean looks the same regardless
 * of the user's terminal theme. Any nested `bgHex` segments emit `\x1b[49m`
 * when they close, which would otherwise "punch a hole" back to the
 * terminal's default background — so we re-assert our background
 * immediately after every such reset.
 */
function paintLine(line: string, width: number): string {
  const padded = padEnd(line, width);
  const repainted = padded.split(BG_OFF).join(BG_OFF + BG_ON);
  return BG_ON + repainted + BG_OFF;
}

function center(s: string, width: number): string {
  const len = visibleLength(s);
  if (len >= width) return s;
  return " ".repeat(Math.floor((width - len) / 2)) + s;
}

/**
 * Centers text within an exact width, padding both sides so the result is
 * always `width` visible characters — unlike `center`, which only pads on
 * the left. Needed for box content lines that must line up with borders.
 */
function centerFixed(s: string, width: number): string {
  const len = visibleLength(s);
  if (len >= width) return s;
  const totalPad = width - len;
  const left = Math.floor(totalPad / 2);
  const right = totalPad - left;
  return " ".repeat(left) + s + " ".repeat(right);
}

/**
 * Word-wraps plain text (no ANSI codes) to the given width, breaking
 * overlong words if necessary. Always returns at least one line.
 */
function wrapText(text: string, width: number): string[] {
  if (width <= 0) return [text];
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph.length === 0) {
      out.push("");
      continue;
    }
    let current = "";
    for (const word of paragraph.split(" ")) {
      let remaining = word;
      while (remaining.length > width) {
        if (current) {
          out.push(current);
          current = "";
        }
        out.push(remaining.slice(0, width));
        remaining = remaining.slice(width);
      }
      const candidate = current ? `${current} ${remaining}` : remaining;
      if (candidate.length > width && current) {
        out.push(current);
        current = remaining;
      } else {
        current = candidate;
      }
    }
    if (current) out.push(current);
  }
  return out.length > 0 ? out : [""];
}

/**
 * Wraps a list of already-colored content lines in a rounded border.
 */
function boxLines(content: string[], color: string, width: number): string[] {
  const c = chalk.hex(color);
  const inner = width - 2;
  const top = c("╭" + "─".repeat(inner) + "╮");
  const bottom = c("╰" + "─".repeat(inner) + "╯");
  const body = content.map(
    (line) => c("│") + " " + padEnd(line, inner - 2) + " " + c("│")
  );
  return [top, ...body, bottom];
}

function statusInfo(record: PlanRecord): { color: string; label: string } {
  if (!record.decision) {
    return { color: PENDING_COLOR, label: "Pending" };
  }
  if (record.decision.approved) {
    return { color: APPROVED_COLOR, label: "Approved" };
  }
  return { color: REJECTED_COLOR, label: "Rejected" };
}

function renderHeader(repoRoot: string, width: number): string[] {
  const inner = width - 4;
  const lines: string[] = [];
  for (const line of LOGO) {
    lines.push(center(chalk.bold.hex(PURPLE)(line), inner));
  }
  lines.push("");
  lines.push(
    center(chalk.hex(PURPLE_DIM).bgHex(BANNER_BG)(" Plan review dashboard "), inner)
  );
  lines.push(center(chalk.hex(MUTED)(repoRoot), inner));
  return boxLines(lines, PURPLE, width);
}

function renderStepLine(step: PlanStep, width: number): string[] {
  const target = step.file ?? step.command;
  const targetSuffix = target ? ` -> ${target}` : "";
  const depsSuffix =
    step.depends_on.length > 0
      ? ` (depends on: ${step.depends_on.join(", ")})`
      : "";
  const full = `[${step.id}] (${step.action}, ${step.complexity}) ${step.description}${targetSuffix}${depsSuffix}`;
  const color = ACTION_COLORS[step.action] ?? TEXT;
  return wrapText(full, width - 4).map((l, i) =>
    chalk.hex(color)(i === 0 ? `  ${l}` : `    ${l}`)
  );
}

function renderBulletList(items: string[], width: number, color: string): string[] {
  const lines: string[] = [];
  for (const item of items) {
    for (const [i, l] of wrapText(item, width - 4).entries()) {
      lines.push(chalk.hex(color)(i === 0 ? `  - ${l}` : `    ${l}`));
    }
  }
  return lines;
}

function typeBadge(type: string): string {
  const color = COMPONENT_TYPE_COLORS[type] ?? MUTED;
  return chalk.hex(color)(`[${type}]`);
}

/**
 * Draws each component as a small colored box (colored by its
 * new/existing/external/removed type), stacked top-to-bottom in the order
 * given and connected by arrows labeled with the relationship between
 * adjacent components, if any. Relationships not captured by the main
 * chain are listed afterwards as "Other connections".
 */
function renderArchitectureDiagram(arch: Architecture, width: number): string[] {
  const lines: string[] = [];
  const innerWidth = width - 4;
  const byId = new Map(arch.components.map((c) => [c.id, c]));

  const longest = Math.max(
    ...arch.components.map((c) => Math.max(c.label.length, `(${c.type})`.length))
  );
  // boxInner is the width between the two border characters, including the
  // 1-space padding on each side added by box() below.
  const boxInner = Math.max(16, Math.min(innerWidth - 4, longest + 4));
  const boxWidth = boxInner + 2;
  const leftPad = " ".repeat(Math.max(0, Math.floor((innerWidth - boxWidth) / 2)));
  const connectorCol = Math.floor(boxWidth / 2);
  const connectorPad = " ".repeat(connectorCol);

  function box(c: ArchitectureComponent): string[] {
    const color = COMPONENT_TYPE_COLORS[c.type] ?? MUTED;
    const c_ = chalk.hex(color);
    const top = c_("┌" + "─".repeat(boxInner) + "┐");
    const bottom = c_("└" + "─".repeat(boxInner) + "┘");
    const labelLine =
      c_("│ ") + chalk.bold.hex(color)(centerFixed(c.label, boxInner - 2)) + c_(" │");
    const typeLine = c_("│ ") + c_(centerFixed(`(${c.type})`, boxInner - 2)) + c_(" │");
    return [top, labelLine, typeLine, bottom];
  }

  const used = new Set<number>();

  for (let i = 0; i < arch.components.length; i++) {
    for (const l of box(arch.components[i])) {
      lines.push(leftPad + l);
    }

    if (i < arch.components.length - 1) {
      const next = arch.components[i + 1];
      const relIdx = arch.relationships.findIndex(
        (r, idx) =>
          !used.has(idx) &&
          ((r.from === arch.components[i].id && r.to === next.id) ||
            (r.from === next.id && r.to === arch.components[i].id))
      );

      let arrow = "▼";
      let label = "";
      if (relIdx >= 0) {
        used.add(relIdx);
        const rel = arch.relationships[relIdx];
        // Point the arrow toward whichever component is the relationship's
        // "to" side, regardless of stacking order.
        arrow = rel.from === next.id ? "▲" : "▼";
        label = rel.label;
      }

      const connector = label ? `│  ${label}` : "│";
      lines.push(leftPad + connectorPad + chalk.hex(MUTED)(connector));
      lines.push(leftPad + connectorPad + chalk.hex(MUTED)(arrow));
    }
  }

  const extra = arch.relationships.filter((_, idx) => !used.has(idx));
  if (extra.length > 0) {
    lines.push("");
    lines.push(chalk.bold.hex(PURPLE)("Other connections"));
    for (const rel of extra) {
      const fromLabel = byId.get(rel.from)?.label ?? rel.from;
      const toLabel = byId.get(rel.to)?.label ?? rel.to;
      for (const l of wrapText(`${fromLabel} → ${toLabel}  ${rel.label}`, innerWidth - 4)) {
        lines.push(chalk.hex(TEXT)(`  ${l}`));
      }
    }
  }

  return lines;
}

function renderArchitecture(arch: Architecture, width: number): string[] {
  const lines: string[] = [];

  lines.push(chalk.bold.hex(PURPLE)("Architecture"));
  for (const l of wrapText(arch.summary, width - 6)) {
    lines.push(chalk.hex(TEXT)(`  ${l}`));
  }

  if (arch.components.length > 0) {
    lines.push("");
    lines.push(chalk.bold.hex(PURPLE)("Components"));
    for (const c of arch.components) {
      const color = COMPONENT_TYPE_COLORS[c.type] ?? MUTED;
      lines.push(`  ${typeBadge(c.type)} ${chalk.bold.hex(color)(c.label)} (${c.id})`);
      for (const l of wrapText(c.description, width - 8)) {
        lines.push(chalk.hex(MUTED)(`      ${l}`));
      }
    }

    lines.push("");
    lines.push(...renderArchitectureDiagram(arch, width));
  }

  if (arch.boundary) {
    lines.push("");
    lines.push(chalk.bold.hex(PURPLE)("Boundary"));
    for (const l of wrapText(arch.boundary, width - 6)) {
      lines.push(chalk.hex(TEXT)(`  ${l}`));
    }
  }

  return lines;
}

function renderCard(record: PlanRecord, width: number): string[] {
  const { color, label } = statusInfo(record);
  const lines: string[] = [];

  lines.push(chalk.bold.hex(color)(`● ${label}`));
  lines.push("");

  lines.push(chalk.bold.hex(PURPLE)("Task"));
  for (const l of wrapText(record.plan.task, width - 6)) {
    lines.push(chalk.hex(TEXT)(`  ${l}`));
  }

  if (record.plan.assumptions.length > 0) {
    lines.push("");
    lines.push(chalk.bold.hex(PURPLE)("Assumptions"));
    lines.push(...renderBulletList(record.plan.assumptions, width, TEXT));
  }

  if (record.plan.architecture) {
    lines.push("");
    lines.push(...renderArchitecture(record.plan.architecture, width));
  }

  lines.push("");
  lines.push(chalk.bold.hex(PURPLE)(`Steps (${record.plan.steps.length})`));
  for (const step of record.plan.steps) {
    lines.push(...renderStepLine(step, width));
  }

  if (record.plan.files_untouched.length > 0) {
    lines.push("");
    lines.push(chalk.bold.hex(PURPLE)("Files left untouched"));
    lines.push(...renderBulletList(record.plan.files_untouched, width, MUTED));
  }

  if (record.plan.questions.length > 0) {
    lines.push("");
    lines.push(chalk.bold.hex(PURPLE)("Open questions"));
    lines.push(...renderBulletList(record.plan.questions, width, TEXT));
  }

  if (record.decision) {
    lines.push("");
    const reasonSuffix = record.decision.reason ? ` — ${record.decision.reason}` : "";
    const decisionText = `Decision: ${
      record.decision.approved ? "approved" : "rejected"
    } at ${record.decision.decided_at}${reasonSuffix}`;
    for (const l of wrapText(decisionText, width - 4)) {
      lines.push(chalk.hex(MUTED)(l));
    }
  }

  return boxLines(lines, color, width);
}

type DecisionMode = "choice" | "reject-reason";
type DecisionOption = "approve" | "reject";

function renderInputBox(
  mode: DecisionMode,
  selected: DecisionOption,
  reply: string,
  status: string | null,
  width: number
): string[] {
  const inner = width - 4;
  const lines: string[] = [];

  lines.push(chalk.hex(PURPLE_DIM).bgHex(BANNER_BG)(" Review this plan "));
  lines.push("");

  const optionLine = (
    option: DecisionOption,
    label: string,
    key: string,
    color: string
  ): string => {
    if (selected === option) {
      return `  ${chalk.bold.hex(color)(`❯ ${label}`)} ${chalk.hex(color)(`[${key}]`)}`;
    }
    return `    ${chalk.hex(MUTED)(label)} ${chalk.hex(MUTED)(`[${key}]`)}`;
  };
  lines.push(optionLine("approve", "Approve", "a", APPROVED_COLOR));
  lines.push(optionLine("reject", "Reject", "r", REJECTED_COLOR));

  if (mode === "reject-reason") {
    lines.push("");
    lines.push(chalk.hex(REJECTED_COLOR)("What should change?"));

    const wrapped = wrapText(`> ${reply}`, inner);
    wrapped.forEach((l, i) => {
      if (i === wrapped.length - 1) {
        lines.push(chalk.hex(TEXT)(l) + chalk.hex(PURPLE)("█"));
      } else {
        lines.push(chalk.hex(TEXT)(l));
      }
    });

    lines.push("");
    for (const l of wrapText("Press Enter to send, or Esc to go back.", inner)) {
      lines.push(chalk.hex(MUTED)(l));
    }
  } else {
    lines.push("");
    for (const l of wrapText(
      "↑/↓ to choose, Enter to confirm — or press a to approve / r to reject.",
      inner
    )) {
      lines.push(chalk.hex(MUTED)(l));
    }
  }

  if (status) {
    lines.push("");
    for (const l of wrapText(status, inner)) {
      lines.push(chalk.hex(APPROVED_COLOR)(l));
    }
  }

  return boxLines(lines, mode === "reject-reason" ? REJECTED_COLOR : PURPLE, width);
}

export const Dashboard: React.FC<DashboardProps> = ({ repoRoot, sessionId }) => {
  const { exit } = useApp();
  const { isRawModeSupported } = useStdin();
  const { stdout } = useStdout();
  const [records, setRecords] = useState<PlanRecord[]>([]);
  const [reply, setReply] = useState("");
  const [decisionMode, setDecisionMode] = useState<DecisionMode>("choice");
  const [selected, setSelected] = useState<DecisionOption>("approve");
  const [status, setStatus] = useState<string | null>(null);
  const [pinned, setPinned] = useState(true);
  const [scrollTop, setScrollTop] = useState(0);
  const [, forceResize] = useState(0);

  // Oldest first, so new plans append to the bottom of the page.
  const ordered = [...records].reverse();
  const pending = ordered.find((r) => r.decision === null) ?? null;

  useEffect(() => {
    const tick = (): void => {
      const next = listPlanRecords(repoRoot, sessionId);
      setRecords((prev) => {
        const prevPendingId = prev.find((r) => r.decision === null)?.id;
        const nextPendingId = next.find((r) => r.decision === null)?.id;
        if (prevPendingId !== nextPendingId) {
          setReply("");
          setStatus(null);
          setDecisionMode("choice");
          setSelected("approve");
        }
        return next;
      });
    };
    tick();
    const interval = setInterval(tick, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [repoRoot, sessionId]);

  useEffect(() => {
    if (!stdout) return;
    const onResize = (): void => forceResize((t) => t + 1);
    stdout.on("resize", onResize);
    return () => {
      stdout.off("resize", onResize);
    };
  }, [stdout]);

  // Enable mouse reporting (SGR mode) so scroll-wheel events arrive as
  // escape sequences we can parse in useInput below.
  useEffect(() => {
    if (!isRawModeSupported || !stdout) return;
    stdout.write("[?1000h[?1006h");
    return () => {
      stdout.write("[?1000l[?1006l");
    };
  }, [isRawModeSupported, stdout]);

  const columns = Math.max(40, (stdout?.columns ?? 80) - 1);
  const rows = Math.max(5, stdout?.rows ?? 24);

  const contentLines: string[] = [];
  contentLines.push(...renderHeader(repoRoot, columns));
  contentLines.push("");

  if (ordered.length === 0) {
    contentLines.push(chalk.hex(MUTED)("Waiting for the first plan from Claude..."));
    contentLines.push("");
  }

  for (const record of ordered) {
    contentLines.push(...renderCard(record, columns));
    contentLines.push("");
  }

  if (pending && isRawModeSupported) {
    contentLines.push(...renderInputBox(decisionMode, selected, reply, status, columns));
    contentLines.push("");
  }

  // Reserve the last terminal row for a status bar.
  const viewportHeight = Math.max(3, rows - 1);
  const maxStart = Math.max(0, contentLines.length - viewportHeight);
  const startIdx = pinned ? maxStart : Math.min(scrollTop, maxStart);
  const visibleLines = contentLines.slice(startIdx, startIdx + viewportHeight);
  // Pad with blank lines so the background fills the whole terminal even
  // when there isn't enough content to reach the bottom (e.g. after
  // resizing to a larger window or going fullscreen).
  while (visibleLines.length < viewportHeight) {
    visibleLines.push("");
  }

  let statusBar: string;
  let statusBarColor = MUTED;
  if (!pinned) {
    statusBar =
      "↕ scrolled — press ↓ / Page Down or start typing to return to the live view";
    statusBarColor = PENDING_COLOR;
  } else if (!isRawModeSupported) {
    statusBar =
      "Watching .jean/plans/ — this window stays open for the rest of the session.";
  } else if (pending) {
    statusBar =
      decisionMode === "choice"
        ? "↑/↓ to choose, Enter to confirm (a/r shortcuts work too). Page Up/Down to scroll."
        : "Type your reason, Enter to send, Esc to go back.";
  } else {
    statusBar = "Watching .jean/plans/. Press q (or Ctrl+C) to close this window.";
  }

  const scrollUp = (step: number): void => {
    const base = pinned ? maxStart : scrollTop;
    setPinned(false);
    setScrollTop(Math.max(0, base - step));
  };

  const scrollDown = (step: number): void => {
    const base = pinned ? maxStart : scrollTop;
    const next = Math.min(maxStart, base + step);
    setScrollTop(next);
    if (next >= maxStart) setPinned(true);
  };

  const approve = (): void => {
    const decision: PlanDecision = {
      approved: true,
      decided_at: new Date().toISOString(),
    };
    writeDecision(repoRoot, sessionId, pending!.id, decision);
    fs.rmSync(pendingFile(repoRoot, sessionId), { force: true });
    setStatus("Approved — sending to Claude...");
  };

  const reject = (): void => {
    const trimmed = reply.trim();
    const decision: PlanDecision = {
      approved: false,
      reason: trimmed || "the user rejected the plan.",
      decided_at: new Date().toISOString(),
    };
    writeDecision(repoRoot, sessionId, pending!.id, decision);
    fs.rmSync(pendingFile(repoRoot, sessionId), { force: true });
    setStatus("Rejection sent — sending to Claude...");
    setReply("");
  };

  useInput(
    (input, key) => {
      if (key.ctrl && input === "c") {
        exit();
        process.exit(0);
        return;
      }

      if (key.pageUp) {
        scrollUp(viewportHeight);
        return;
      }

      if (key.pageDown) {
        scrollDown(viewportHeight);
        return;
      }

      // Scroll-wheel events arrive as SGR mouse escape sequences
      // (e.g. "[<64;12;5M" for wheel-up, "[<65;12;5M" for wheel-down) once
      // mouse reporting is enabled. Ink strips the leading ESC and sets
      // key.meta for any escape sequence it doesn't recognize.
      const mouseMatch = /^\[<(\d+);\d+;\d+[Mm]$/.exec(input);
      if (mouseMatch) {
        const button = Number(mouseMatch[1]);
        if (button === 64) {
          scrollUp(WHEEL_SCROLL_LINES);
        } else if (button === 65) {
          scrollDown(WHEEL_SCROLL_LINES);
        }
        return;
      }

      if (pending && isRawModeSupported) {
        if (!pinned) setPinned(true);

        if (decisionMode === "choice") {
          // Up/down (like a Claude Code y/n prompt) move the selection
          // between Approve and Reject — there are only two options, so
          // either direction toggles.
          if (key.upArrow || key.downArrow) {
            setSelected((s) => (s === "approve" ? "reject" : "approve"));
            return;
          }
          if (key.return) {
            if (selected === "approve") {
              approve();
            } else {
              setDecisionMode("reject-reason");
              setReply("");
            }
            return;
          }
          if (input === "a" || input === "A") {
            setSelected("approve");
            approve();
            return;
          }
          if (input === "r" || input === "R") {
            setSelected("reject");
            setDecisionMode("reject-reason");
            setReply("");
            return;
          }
          if (key.escape) {
            exit();
            process.exit(0);
          }
          return;
        }

        // decisionMode === "reject-reason" — typing a reason, with the
        // Approve/Reject list still visible above so Esc can back out.
        if (key.escape) {
          setDecisionMode("choice");
          setReply("");
          return;
        }
        if (key.return) {
          reject();
          return;
        }
        if (key.backspace || key.delete) {
          setReply((r) => r.slice(0, -1));
          return;
        }
        if (input && !key.ctrl && !key.meta) {
          setReply((r) => r + input);
        }
        return;
      }

      if (key.upArrow) {
        scrollUp(1);
        return;
      }

      if (key.downArrow) {
        scrollDown(1);
        return;
      }

      // Any other key returns to the live view at the bottom.
      if (!pinned) setPinned(true);

      if (!pending) {
        if (input === "q" || key.escape) {
          exit();
          process.exit(0);
        }
      }
    },
    { isActive: Boolean(isRawModeSupported) }
  );

  const fullWidth = Math.max(40, stdout?.columns ?? 80);

  return (
    <Box flexDirection="column" width="100%">
      {visibleLines.map((line, i) => (
        <Text key={i} wrap="truncate-end">
          {paintLine(line, fullWidth)}
        </Text>
      ))}
      <Text color={statusBarColor} wrap="truncate-end">
        {paintLine(statusBar, fullWidth)}
      </Text>
    </Box>
  );
};
