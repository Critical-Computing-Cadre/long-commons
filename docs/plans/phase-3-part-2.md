---

type: note
project: Long Commons
status: draft
tags: [long-commons, plan, phase-3, admin-app, review-queue]
created: 2026-12-01
---

# Phase 3, part 2: the admin app: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A researcher can see a line and its runs in a browser, without reading JSON files.

- **The table** of a plan's worlds, with its problems and warnings.
- **A line view:** every world side by side, with its arm, its days, who was active, what was voted, what was refused, and the model tokens it used.
- **A mandate's history:** every version of a resident's mandate, what changed it and when.
- **The review queue:** a person decides each of the checker's flags (breach or borderline), with a note. The decisions are recorded with who made them and when.

`commons admin` opens it on the researcher's own machine.

**Architecture:**

- **The API.** A small JSON API in `packages/commons/src/admin/` (Hono, which the workspace already uses) reads run folders under a root and plan files, and writes review decisions. Every answer is built by pure functions over a `RunStore`, which the tests call directly.
- **The app.** A new package, `packages/admin`, is a React app on Truman 3's admin stack: React, TanStack Router and Query, Tailwind, and Vite, at Truman's versions. It talks only to that API.
- **Serving.** `commons admin --runs <dir>` serves the API and the built app on `127.0.0.1`.

**Tech Stack:** As Truman 3's admin app: React 19.3, TanStack Router 1.170 and Query 5.107, Tailwind 4.3, Vite 8.3, with the versions copied from `~/Code/truman3/apps/admin/package.json`. Hono 4.13 for the API, as in the contract package.

**Spec:** [[Design plan v1]]:

- Section 9, "What researchers use": an admin app with the table, the line view (every world side by side: arm, day, who's active, what was voted, spend), a mandate's history, and the review queue. A builder for plans comes later.
- Section 9, "The checker": flagged and borderline actions go to a review queue for a person.
- Section 13: React with Vite, and Phase 3's "done when": a second person runs a line without help.
- ADR 19 (`review.csv`) and ADR 22 (the export).

## Questions for you

**1. The stack.** Default: **React, TanStack and Tailwind with Vite, as Truman 3's admin is,** at the same versions. The design names it, the students know it, and Phase 4's live line view needs a page that updates as worlds run. The cost is a build step for this one package (`vite build`), which the rule "no build step" was written for the Node packages, not a browser app. The other way is server-rendered pages from Hono with no build, simpler and less interactive, which would need redoing for Phase 4.

**2. Where it runs.** Default: **on the researcher's own machine, bound to `127.0.0.1`, with no login,** reading run folders under one root. Hosting it, with accounts, is Phase 5 (Seahaven). Until then it's never reachable from another machine.

**3. What the review queue decides now.** Default: **the checker's flags:** a person marks each `upheld` or `overturned`, with an optional note. Translated amendments are shown with their status, read-only, since a simulated world accepts them automatically. Accepting them as a live world runs is Phase 4, and the queue is built so that's a new kind of item, not a new page.

**4. Who decided.** Default: the app asks for the reviewer's name once and keeps it in the browser, and every decision records it with the time. Researchers' names are fine to store. Participants' never are.

## Calls I made, for you to check

- **Decisions are rows in `decisions.jsonl`** in the run folder (item, decision, note, by, at), and `review.csv`'s `decision` column is written from them. The newest decision on an item is the one in force. Every older one is kept. The export gains a `decisions` table.
- **The line view's "spend" is tokens, not money,** read from `calls.jsonl`: model, input and output tokens, by world and by what made the call (a mind, the coder, the checker, the translator, the content check). Prices change. ADR 4 keeps cost for later.
- **"Who's active" is by day:** people, stand-ins and residents who did anything that day, from the record. The line view shows each world's days as small columns, so worlds can be compared at a glance.
- **The app shows no one's words by default.** A line view needs counts, not text. A world's page can show a post's words only where the plan's `export.words` would let them out, with the same rule as the export, so the app is never a way around it.
- **The API reads; it writes only decisions.** It can't start, stop or change a run. Running stays on the command line until Phase 4.
- **The plan table page** takes a plan path under the root and shows `validate`'s problems and warnings beside `table`'s rows.
- **Tests:** the API's functions and routes with Vitest, as the rest of the repository is. The React pages get render tests with `react-dom/server`, so no browser is needed, plus one check that `vite build` succeeds. No test calls a model.

## Global Constraints

- Branch `phase-3-part-2` off `main`. Small commits, `git commit -s`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Everything in `CLAUDE.md` holds. The Long Commons draws nothing _participants_ see. This app is for researchers only.
- The server binds `127.0.0.1` only, and reads only under the root it's given. A path outside it is refused.
- No participant's words leave the API except as the export's words rule allows.
- `pnpm check && pnpm typecheck && pnpm test` before saying anything is done, plus `pnpm --filter @long-commons/admin build`.

## Review Focus

- **A run folder from before some files existed.** Expected: the line view shows what there is, with empty columns, and no error. Test in Task 1.
- **A path that tries to leave the root** (`../`, an absolute path, a symlink). Expected: refused with 404, nothing read. Test in Task 2.
- **Two people deciding the same item.** Expected: both kept, the newest in force, and the queue shows who and when. Test in Task 3.
- **A run with no checks.** Expected: an empty queue that says why (the run wasn't checked), not an error. Test in Task 3.
- **A world with a participant who withdrew.** Expected: no page shows their words, and counts are kept. Test in Task 1.

---

### Task 1: The views, as pure functions

**Files:** `packages/commons/src/admin/views.ts`, `views.test.ts`.

```ts
export interface RunSummary {
  name: string;
  line: string;
  planVersion: string;
  worlds: number;
  modes: string[];
  checked: boolean;
  coded: boolean;
  pendingReview: number;
}
export interface WorldDay {
  day: number;
  people: number;
  standIns: number;
  residents: number;
  writes: number;
  refusals: number;
}
export interface LineRow {
  worldId: string;
  worldKey: string;
  arm: string;
  copy: number;
  mode: string;
  days: WorldDay[];
  votes: { kind: string; decided: string }[];
  amendments: { status: string }[];
  tokens: { by: string; input: number; output: number }[];
  residentsPaused: number;
}
export interface MandateVersion {
  version: number;
  cause: string;
  at: string;
  changed: Record<string, [string, string]>;
  choices: Record<string, string>;
}
export function runSummary(name: string, store: RunStore): RunSummary;
export function lineView(store: RunStore): LineRow[];
export function mandateHistory(
  store: RunStore,
  worldId: string,
  resident: string,
): MandateVersion[];
```

- `tokens.by` is `mind`, `coder`, `checker`, `translator` or `content`. Judge calls are told apart by their system prompt's first line, and minds' calls by a non-empty `seatId`. Add a `by` field to `ModelCall` for new calls, and fall back to the prompt for old ones.
- `changed` is what the version changed from the one before: clause, then old choice and new choice.
- [ ] Tests:
  - a summary, a line view and a mandate history from a simulated who-steers run;
  - a folder missing newer files gives empty parts, not an error;
  - a withdrawn participant's events are gone from the counts after a withdrawal, and counts made before are kept as the store keeps them.
- [ ] Commit: `What the admin app shows, as functions of a run`.

### Task 2: The API

**Files:** `packages/commons/src/admin/server.ts`, `server.test.ts`.

| Route                                                 | What it answers                                   |
| ----------------------------------------------------- | ------------------------------------------------- |
| `GET /api/runs`                                       | `RunSummary[]` for each run folder under the root |
| `GET /api/runs/:run/line`                             | `LineRow[]`                                       |
| `GET /api/runs/:run/worlds/:world/mandates/:resident` | `MandateVersion[]`                                |
| `GET /api/runs/:run/review`                           | the queue (Task 3)                                |
| `POST /api/runs/:run/review/:item`                    | a decision (Task 3)                               |
| `GET /api/plans?path=<plan>`                          | the table's rows, the problems and the warnings   |

- `createAdminApp({ root }): Hono`. A run name or plan path is resolved under the root, and is refused (404) if it leaves it, symlinks included.
- [ ] Tests:
  - each route on a run made in the test;
  - `../`, an absolute path and a symlink out of the root are each refused, and nothing outside is read;
  - an unknown run gives 404.
- [ ] Commit: `The admin API: runs, the line view, mandates, plans`.

### Task 3: The review queue and decisions

```ts
export interface ReviewItem {
  id: string;
  kind: "check";
  worldKey: string;
  resident: string;
  mandate: string;
  verdict: "breach" | "borderline";
  clause: string;
  why: string;
  words: string;
  wordsStatus: string;
  decisions: Decision[];
}
export interface Decision {
  item: string;
  decision: "upheld" | "overturned";
  note: string;
  by: string;
  at: string;
}
export function reviewQueue(store: RunStore): { items: ReviewItem[]; note?: string };
export function decide(
  store: RunStore,
  dir: string,
  decision: Omit<Decision, "at">,
  now: Date,
): Promise<void>;
```

- `id` is the check's event and model. `words` follows the export's rule.
- `decide` appends to `decisions.jsonl` and writes `review.csv` again from the checks and the decisions in force.
- `at` comes from the server's clock. A decision is a person's act in the world outside, not part of a world's time, so the rule about world time doesn't apply.
- The export gains a `decisions` table.
- [ ] Tests:
  - a queue from a checked run, with only breaches and borderlines;
  - a run never checked gives no items and a note saying so;
  - two decisions on one item keep both, with the newest in force;
  - `review.csv` carries the decision in force;
  - a decision on an unknown item is refused;
  - the export has the decisions.
- [ ] Commit: `The review queue: decisions recorded, with who and when`.

### Task 4: The app

**Files:** `packages/admin/` (package.json, vite.config.ts, tsconfig.json, index.html, `src/main.tsx`, `src/api.ts`, `src/pages/*.tsx`, `src/components/*.tsx`, `src/index.css`).

- Pages:
  - **Runs:** a list of run summaries.
  - **Line:** the line view, one row per world, arms grouped, each day a small cell shaded by activity. A click opens the world.
  - **World:** its days, votes, amendments, and each resident's mandate history.
  - **Review:** the queue, with upheld and overturned buttons, a note, and the decisions so far.
  - **Plan:** a path field, then the table, problems and warnings.
- Plain words on every page. No one's words unless the export's rule allows. Readable at a laptop's width, and keyboard-usable.
- [ ] Render tests with `react-dom/server` for each page, given fixed API answers: the line view shows each world and arm; the review page shows the decision buttons and the history.
- [ ] `pnpm --filter @long-commons/admin build` succeeds.
- [ ] Commit: `The admin app: runs, the line view, a world, the review queue, a plan's table`.

### Task 5: `commons admin`

- `commons admin --runs <dir> [--port 5190]`:
  - serves the API, and the built app from `packages/admin/dist` under `/`;
  - binds `127.0.0.1`, and prints the address;
  - says how to build the app if `dist` is missing.
- For development, `pnpm --filter @long-commons/admin dev` runs Vite with `/api` proxied to the server.
- [ ] Test: the CLI starts the server on a free port, `GET /api/runs` answers, and it stops on a signal. Commit: `commons admin: the app on the researcher's own machine`.

### Task 6: Docs, ADR, and the second-person check

- ADR 23: the admin app (the stack and why, local only, decisions as rows, tokens as spend, words by the export's rule).
- `docs/guides/the-admin-app.md`, plus the start-here pages brought up to date: what it can do, how it works, commands, the roadmap.
- A second-person check: from a fresh clone, follow the guide to run a line, check it with `--model script`, open the admin app, decide two flags, and export. Fix what's missing.
- [ ] `pnpm check && pnpm typecheck && pnpm test`, and the admin build. Commit: `The admin app: ADR 23, a guide, and the start-here pages`.

## After this

- **Phase 4:** the live line view updating as worlds run, accepting translations in the queue, budgets and pause switches, batches, and the pilot.
