import React, { useEffect, useState } from "react";
import { Box, Text, useApp, useInput, useStdin, useStdout } from "ink";
import chalk from "chalk";
import {
  decideFromReply,
  listPlanRecords,
  pendingFile,
  writeDecision,
  PlanRecord,
} from "../lib/plans";
import { PlanStep } from "../schema";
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
const BANNER_BG = "#2b3470";
const BG = "#10173a";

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
  return wrapText(full, width - 4).map((l, i) =>
    chalk.hex(TEXT)(i === 0 ? `  ${l}` : `    ${l}`)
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

function renderInputBox(reply: string, status: string | null, width: number): string[] {
  const inner = width - 4;
  const lines: string[] = [];

  lines.push(chalk.hex(PURPLE_DIM).bgHex(BANNER_BG)(" ✎ Your reply "));
  lines.push("");

  const wrapped = wrapText(`> ${reply}`, inner);
  wrapped.forEach((l, i) => {
    if (i === wrapped.length - 1) {
      lines.push(chalk.hex(TEXT)(l) + chalk.hex(PURPLE)("█"));
    } else {
      lines.push(chalk.hex(TEXT)(l));
    }
  });

  lines.push("");
  for (const l of wrapText(
    'Type "approve" and press Enter to proceed, or describe what to change and press Enter to revise.',
    inner
  )) {
    lines.push(chalk.hex(MUTED)(l));
  }

  if (status) {
    lines.push("");
    for (const l of wrapText(status, inner)) {
      lines.push(chalk.hex(APPROVED_COLOR)(l));
    }
  }

  return boxLines(lines, PURPLE, width);
}

export const Dashboard: React.FC<DashboardProps> = ({ repoRoot, sessionId }) => {
  const { exit } = useApp();
  const { isRawModeSupported } = useStdin();
  const { stdout } = useStdout();
  const [records, setRecords] = useState<PlanRecord[]>([]);
  const [reply, setReply] = useState("");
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
    contentLines.push(...renderInputBox(reply, status, columns));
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
    statusBar = "↑/↓ or Page Up/Down to scroll. Press Ctrl+C to close this window.";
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

  useInput(
    (input, key) => {
      if (key.ctrl && input === "c") {
        exit();
        process.exit(0);
        return;
      }

      if (key.upArrow || key.pageUp) {
        scrollUp(key.pageUp ? viewportHeight : 1);
        return;
      }

      if (key.downArrow || key.pageDown) {
        scrollDown(key.pageDown ? viewportHeight : 1);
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

      // Any other key returns to the live view at the bottom.
      if (!pinned) setPinned(true);

      if (!pending) {
        if (input === "q" || key.escape) {
          exit();
          process.exit(0);
        }
        return;
      }

      if (key.escape) {
        exit();
        process.exit(0);
        return;
      }

      if (key.return) {
        const decision = decideFromReply(reply);
        writeDecision(repoRoot, sessionId, pending.id, decision);
        fs.rmSync(pendingFile(repoRoot, sessionId), { force: true });
        setStatus(
          decision.approved
            ? "Approved — sending to Claude..."
            : "Rejection sent — sending to Claude..."
        );
        setReply("");
        return;
      }

      if (key.backspace || key.delete) {
        setReply((r) => r.slice(0, -1));
        return;
      }

      if (input && !key.ctrl && !key.meta) {
        setReply((r) => r + input);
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
