<p align="center">
  <img src="jean-logo.svg" alt="Jean" width="500" />
</p>

# Jean

Plan-first workflow tooling for Claude Code.

## Install

Jean isn't published to the npm registry yet, so install it from source:

```bash
git clone https://github.com/JoeBai3r/Jean.git
cd Jean
npm install
npm run build
npm link
```

`npm link` makes the `jean` command available globally (backed by this
checkout). To update later, `git pull && npm run build` inside the
checkout is enough — no need to re-link.

## Usage

Inside any repository you want Jean to manage:

```bash
jean init
```

This will:

1. Create a `.jean/` directory containing:
   - `config.json` — local configuration (`approval_mode`, `file_threshold`, `version`, `repo_root`)
   - `hooks/intercept.sh` — entry point for Claude Code hooks (see below)
   - `plans/` — plans detected from Claude's responses, including `pending.json`
     while a plan is awaiting approval
2. Append a `## jean` section to `CLAUDE.md` (creating it if needed) that instructs
   Claude Code to produce a structured JSON plan before making changes and wait for approval.
3. Register two hooks in `~/.claude/settings.json` (existing hooks are preserved):
   - `UserPromptSubmit` (30s timeout)
   - `Stop` (600s timeout)

   Both point at `.jean/hooks/intercept.sh`, which forwards to this package's
   compiled hook dispatcher along with the absolute path of the repo it was installed in.

## How it works

```
User types a task in Claude Code
        │
        ▼
UserPromptSubmit hook fires
  → dispatcher checks the session's cwd against the repo this hook was
    installed for; sessions in other directories are left untouched
  → for a matching repo, appends a reminder to output a plan as JSON and
    wait for approval (placeholder wording — see src/lib/prompts.ts)
        │
        ▼
Claude produces a plan JSON and stops (as instructed)
        │
        ▼
Stop hook fires
  → dispatcher reads the transcript, extracts the last assistant message,
    and looks for JSON matching PlanSchema (src/schema.ts)
  → if found, writes the plan to .jean/plans/<sessionId>/<id>.json and
    .jean/plans/<sessionId>/pending.json
  → the dispatcher launches a persistent dashboard TUI in a new terminal
    window (kitty, etc.), if one isn't already running for this session
    (tracked via .jean/plans/<sessionId>/dashboard.pid). It polls
    .jean/plans/<sessionId>/ and shows the full pending plan plus recent
    history for that session only — a fresh (non `--resume`) Claude
    session starts with no prior plan history, even in the same repo.
  → the hook then waits (polling, up to ~580s) for a decision to be
    recorded for this plan
        │
        ▼
User types a reply directly in the dashboard window:
  - "approve" / "yes" / "y" / "lgtm" / "go ahead" / "proceed" → approved
  - anything else → rejection, with the typed text as the reason
  → the dashboard writes .jean/plans/<sessionId>/<id>.decision.json and
    consumes pending.json
        │
        ▼
The waiting Stop hook picks up the decision and blocks the stop with:
  - "PLAN_APPROVED, proceed with implementation", or
  - "PLAN_REJECTED: <the user's reply>, revise the plan"
  → Claude continues the turn using that reason as its next instruction —
    no need to switch back to the Claude Code terminal

If the user doesn't respond in the dashboard before the poll times out,
the Stop hook falls back to a short reason telling Claude the plan is
ready for review in the dashboard (without re-printing it). In that case
the user can still reply in the Claude Code terminal as before — the
UserPromptSubmit hook will pick up pending.json and record the decision
the same way.
```

## Reviewing past plans

```bash
jean review
```

Run inside a repo that's been `jean init`-ed to open the dashboard in a
new terminal window for the most recently active session, showing all
plans recorded in `.jean/plans/<sessionId>/` along with their
approve/reject decisions. Scroll with ↑/↓, Page Up/Down, or your mouse
wheel; press `q` (or Ctrl+C) to close the window.

## Status

The plan JSON schema/wording and the interceptor's enrichment text are
placeholders for now:

- `src/lib/prompts.ts` — enrichment / approval / rejection text
- `src/schema.ts` — `PlanSchema` (zod)

`status` and other CLI commands are not yet implemented.
