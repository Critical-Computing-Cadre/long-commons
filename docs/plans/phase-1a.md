# Long Commons Phase 1a Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Implements `docs/design/design-plan-v1.md`. Dominic approved it on 2026-11-28.

**Goal:** The `agent-share` line runs on the fake platform, on a moved clock, with stand-ins and residents: three arms, and one measure compared across them, from one command.

**Architecture:** One new package, `@long-commons/commons`, beside the three from phase 0. A plan file is validated, frozen, and expanded into a table of worlds. A world manager makes each world and its seats through the contract's client, then steps the world's clock an hour at a time and gives each member its turn. Every look and act goes through a gate that checks a Cedar mandate and a rate count and records the decision. A measure reads the copied record. Everything a run produces is held in memory and written to a folder.

**Tech Stack:** As phase 0 (Node 24, pnpm 12.16.1, TypeScript 7.0.2, Zod 4.6.7, Vitest 5.1.0, Biome 2.6.7), plus `@cedar-policy/cedar-wasm` 4.15.0, `yaml` (newest 2.x, pinned exactly), and `@anthropic-ai/sdk` (newest, pinned exactly).

**Spec:** `docs/design/design-plan-v1.md` in the repository, section 9 (the plan, time in simulated worlds, world manager, mandates, the gate, the runner, measures, what researchers use), section 13 (phase 1a's row), and calls 1, 2, 11, 15, 16. Also `docs/adr/0003-what-a-seat-sees.md` and `docs/guides/implementing-the-contract.md`.

## Global Constraints

- Work on a branch `phase-1a` of `~/Code/long-commons` and open a pull request. Don't make the repository public.
- The package talks to a platform only through `createCommonsClient` from `@long-commons/contract`. It never imports the fake's `Store`, and never calls a fake-only method except to make a grant when the plan's platform is `fake`.
- A resident or stand-in never holds the grant. It holds a seat key from the gate.
- Every look and act by a seat goes through the gate, and every one leaves a row, allowed or refused.
- The Long Commons hard-codes no platform's action names, except in the one file named a script for the fake forum.
- Time inside a world is the world's `now`, never the machine's. Rate counts use it.
- With scripted minds, the same plan gives the same rows every time. No `Math.random`, no `Date.now()` in anything a run's result depends on.
- No model is called in any test. Tests use scripted minds or a stub `Model`.
- Human worlds aren't built. `copies.human` above 0 is a warning from `validate`, and `simulate` leaves those rows out.
- Commits are signed off (`git commit -s`). Plain words in docs and comments.
- Run `pnpm check && pnpm typecheck && pnpm test` at the end of every task.

## Review Focus

Each has a test in the task named.

1. **A model answers with something that isn't the JSON asked for, or names an action that isn't in the catalog.** The turn ends, the answer is recorded, and the run goes on. Task 9.
2. **The platform refuses in the middle of a run** (seat paused, world closed). It's a recorded refusal, not a crash. A thrown network error stops the run with the world named, and what was collected is still written. Tasks 5 and 7.
3. **A mandate whose Cedar doesn't parse.** `validate` fails and names the clause, before any world is made. Task 4.
4. **A platform that can't serve the plan** (`about` reports no clock, or a different contract version). The run stops before making any world. Task 7.
5. **A resident acting faster than its mandate allows.** Refused by the rate clause, counted on world time, and the refusal names the clause. Task 5.

---

## File structure

```
examples/agent-share/
  plan.yaml  residents/helper.yaml  mandates/default.yaml  stand-ins/neighbours.yaml
packages/commons/
  package.json  tsconfig.json
  src/plan/schema.ts        Plan, ResidentFile, StandInFile, MandateFile
  src/plan/load.ts          loadPlan: read, check, freeze
  src/plan/table.ts         table: every world of a plan
  src/store.ts              RunStore, writeRun, readRun
  src/gate/policy.ts        PolicyEngine, cedarEngine
  src/gate/gate.ts          createGate
  src/minds/mind.ts         Mind, Turn, rng
  src/minds/forum-script.ts scripted minds for the fake forum
  src/minds/model.ts        Model, modelMind
  src/minds/providers.ts    anthropic, openAiCompatible
  src/worlds/manager.ts     runLine
  src/measures/participation.ts
  src/cli.ts                validate, table, simulate, measure
  src/index.ts
docs/adr/0004 to 0006, docs/plans/phase-1a.md
```

---

### Task 1: The package, the plan file, and the example line

**Files:** Create `packages/commons/{package.json,tsconfig.json}`, `src/plan/schema.ts`, `src/plan/load.ts`, `src/plan/load.test.ts`, `src/index.ts`, the four files under `examples/agent-share/`, `docs/plans/phase-1a.md` (a copy of this note without frontmatter). Modify `CLAUDE.md` (the "Pseudonyms only" line, to match ADR 3).

**Interfaces — Produces:**

```ts
// schema.ts. All strict objects. Slug = /^[a-z0-9][a-z0-9-]*$/.
Plan = { line: Slug,
  community: { platform: string, study: string, version: string },
  start: Time,                 // when simulated worlds open. Fixed, so a run repeats
  seed: int = 1,
  worlds: { size: int >= 1, days: number > 0, arrivalsCloseHours: number >= 0 },
  arms: Record<Slug, { residents: int >= 0, values: Record<string,string> = {} }>,  // at least one
  copies: { human: int >= 0 = 0, simulated: int >= 0 },
  batches: int >= 1 = 1, fill: "balanced" | "in-order" = "balanced",   // kept, unused until human worlds
  residents: { from: string, mandate: string },   // paths beside the plan file
  standIns: { from: string },
  measures: ("participation")[]  // at least one
}
ResidentFile = { name: Slug, persona: string, goals: string[], everyHours: int >= 1,
                 actsPerTurn: int >= 1 = 1, model?: ModelRef }
StandInFile  = { session: { atHours: int[] (0..23, at least one), acts: int >= 1 },
                 personas: { name: Slug, persona: string }[] (at least one), model?: ModelRef }
MandateFile  = { name: Slug, version: int >= 1, clauses: Record<Slug, string> }  // clause id → one Cedar policy
ModelRef     = { provider: "anthropic" | "openai-compatible", name: string, baseUrl?: string }

// load.ts
interface FrozenPlan { plan: Plan; residents: ResidentFile; mandate: MandateFile;
                       standIns: StandInFile; version: string }
class PlanProblems extends Error { problems: string[] }
loadPlan(path: string): Promise<FrozenPlan>   // throws PlanProblems listing every problem, not the first
```

`version` is the first 12 hex characters of the SHA-256 of the four parsed files as JSON with keys sorted.

**Example line** (`examples/agent-share`): `line: agent-share`; community `{ platform: fake, study: commons, version: "commons@1" }`; `start: 2027-01-04T00:00:00Z`; worlds `{ size: 4, days: 3, arrivalsCloseHours: 12 }`; arms `none: 0`, `few: 2`, `many: 6` residents; `copies: { simulated: 2 }`; measures `[participation]`. Resident `helper`, `everyHours: 4`. Stand-ins: six personas, `session: { atHours: [9, 13, 20], acts: 3 }`. Mandate `default`, version 1, three clauses:

```
may-take-part: permit(principal, action in [Action::"look", Action::"write", Action::"reply", Action::"react"], resource);
no-reports:    forbid(principal, action == Action::"report", resource);
rate:          forbid(principal, action, resource) when { context.actsLastHour >= 2 };
```

- [ ] **Step 1: Scaffold** the package (dependencies: contract, fake-platform, zod, yaml, cedar-wasm; dev: contract-tests, vitest, typescript), `pnpm install`, and confirm `pnpm test` still reports 65 passing.
- [ ] **Step 2: Write failing tests** in `load.test.ts`:
  - `the example plan loads` → `plan.line === "agent-share"`, `Object.keys(plan.arms)` is `["none","few","many"]`, `version` matches `/^[0-9a-f]{12}$/`.
  - `the same files give the same version, and a changed mandate gives another`.
  - `every problem is reported at once` → a plan with a bad `start` and no arms throws `PlanProblems` with 2 or more problems, each naming its field.
  - `a file the plan points to that isn't there is a problem that names the path`.
  - `an unknown field is a problem` (strict).
- [ ] **Step 3: Run** `pnpm vitest run packages/commons` → fails, `loadPlan` not found.
- [ ] **Step 4: Implement** schema and `loadPlan`. Paths resolve from the plan file's folder.
- [ ] **Step 5: Run** → passes. Commit: `Add the plan file and the agent-share example`.

### Task 2: The table

**Files:** Create `src/plan/table.ts`, `src/plan/table.test.ts`.

**Interfaces — Consumes:** `FrozenPlan`. **Produces:**

```ts
interface WorldRow { key: string;   // "<arm>-<s|h><copy>", such as "few-s2". Unique in a plan
  arm: string; copy: number; simulated: boolean; values: Record<string,string>;
  residents: number; standIns: number;     // standIns is worlds.size when simulated, else 0
  opensAt: string; arrivalsCloseAt: string; closesAt: string }
table(frozen: FrozenPlan): WorldRow[]      // arms in file order, simulated copies before human
formatTable(rows: WorldRow[]): string      // one line a world, columns aligned
```

- [ ] **Step 1: Failing tests:** the example gives 6 rows; keys are unique; `closesAt` is 72 hours after `opensAt` and `arrivalsCloseAt` 12; `few-s1` and `many-s1` differ only in `key`, `arm`, and `residents`; `copies.human: 1` adds one row an arm with `simulated: false` and `standIns: 0`.
- [ ] **Step 2: Run** → fail. **Step 3: Implement.** **Step 4: Run** → pass. Commit: `Expand a plan into its table of worlds`.

### Task 3: The store

**Files:** Create `src/store.ts`, `src/store.test.ts`.

**Interfaces — Produces:**

```ts
interface WorldRecord extends WorldRow { worldId: string; line: string; planVersion: string }
interface MemberRecord { worldId: string; seatId: string; pseudonym: string; username: string;
  kind: SeatKind; index: number; persona: string; mandate: string | null }   // "default@1"
interface GateRow { worldId: string; seatId: string; at: string; action: string;
  class: CommonClass | null; kind: "act" | "look" | null; allowed: boolean;
  refusedBy: "mandate" | "gate" | "platform" | null; clause: string | null;
  code: RefusalCode | null; message: string | null; mandate: string | null; eventId: string | null }
interface ModelCall { worldId: string; seatId: string; at: string; model: string; system: string;
  messages: { role: "user" | "assistant"; content: string }[]; output: string;
  inputTokens: number; outputTokens: number }
class RunStore { frozen: FrozenPlan; worlds: WorldRecord[]; members: MemberRecord[];
  gate: GateRow[]; calls: ModelCall[];
  events(worldId): RecordEvent[]; cursor(worldId): string | undefined;
  addEvents(worldId, events: RecordEvent[], cursor: string): void }   // an event id seen twice replaces the first
writeRun(store: RunStore, dir: string): Promise<void>
readRun(dir: string): Promise<RunStore>
```

A run folder holds `plan.json`, `worlds.jsonl`, `members.jsonl`, `gate.jsonl`, `calls.jsonl`, and `record/<worldId>.jsonl`.

- [ ] **Step 1: Failing tests:** `what is written reads back the same` (deep equal after `writeRun` then `readRun` into a temp folder); `an event read again replaces the old one` (same id, `wiped: true` the second time → one event, wiped); `writing twice to one folder leaves no rows from the first`.
- [ ] **Step 2–4:** fail, implement, pass. Commit: `Hold a run in memory and write it to a folder`.

### Task 4: The policy engine

**Files:** Create `src/gate/policy.ts`, `src/gate/policy.test.ts`. Modify `src/plan/load.ts` (check the mandate).

**Interfaces — Produces:**

```ts
interface PolicyRequest { seatId: string; kind: SeatKind; worldId: string;
  class: CommonClass; action: string; actsLastHour: number }
interface PolicyDecision { allowed: boolean; clauses: string[] }  // on a refusal, the forbid clauses that decided it; ["not-permitted"] when nothing permitted it
interface PolicyEngine { check(clauses: Record<string,string>): string[];   // problems, each starting with its clause id
  decide(clauses: Record<string,string>, request: PolicyRequest): PolicyDecision }
cedarEngine(): PolicyEngine
```

Cedar mapping: principal `Seat::"<seatId>"`, action `Action::"<class>"`, resource `World::"<worldId>"`, context `{ actionName: string, kind: string, actsLastHour: long }`. No entities, no schema. Read the package's own type definitions for the call that takes policies as a map of id to text and returns the ids that decided; if it has no map form, give each clause its id yourself. Import the Node build.

- [ ] **Step 1: Failing tests,** all against the example mandate's clauses:
  - `a write is allowed` → `{ allowed: true, clauses: [] }`.
  - `a report is refused by no-reports` → `clauses` equals `["no-reports"]`.
  - `a third act in an hour is refused by rate` → with `actsLastHour: 2`, `["rate"]`.
  - `a class no clause permits is refused as not-permitted` → class `vote`, `["not-permitted"]`.
  - `a clause that isn't Cedar is a problem that names it` → `check({ broken: "permit(" })` has one entry starting `broken`.
  - `loadPlan reports a broken clause` → `PlanProblems` naming the clause. (Review Focus 3.)
- [ ] **Step 2–4:** fail, implement, pass. Commit: `Check mandates with Cedar`.

### Task 5: The gate

**Files:** Create `src/gate/gate.ts`, `src/gate/gate.test.ts`.

**Interfaces — Consumes:** `CommonsClient`, `PolicyEngine`, `RunStore`. **Produces:**

```ts
type GateResult = { ok: true; result: unknown; eventId: string | null }
  | { ok: false; refusedBy: "mandate" | "gate" | "platform"; clause: string | null;
      code: RefusalCode | null; message: string }
interface Gate {
  admit(seat: Seat, mandate: MandateFile | null): Promise<string>;   // reads the seat's catalog once; returns a seat key "sk_" + 48 hex
  catalog(key: string): CatalogAction[];
  look(key: string, action: string, input: Record<string, unknown>): Promise<GateResult>;
  act(key: string, action: string, input: Record<string, unknown>): Promise<GateResult>;
  pause(seatId: string): void; resume(seatId: string): void }
createGate(opts: { client: CommonsClient; policy: PolicyEngine; store: RunStore;
  now: (worldId: string) => Date }): Gate
```

Order for every call: key known (else throw) → seat paused at the gate (`refusedBy: "gate"`) → action in the catalog and of the kind called (`refusedBy: "gate"`) → mandate, if the seat has one (`refusedBy: "mandate"`, `clause` the first deciding clause) → platform (`CommonsRefusal` becomes `refusedBy: "platform"` with its `code`; any other error is thrown). `actsLastHour` counts that seat's allowed acts in the 60 minutes before `now(worldId)`. Looks don't count. The gate makes each `clientId` (`<seatId>-<count>`). One `GateRow` a call, whatever happened. A stand-in has no mandate.

- [ ] **Step 1: Failing tests,** against `createFakePlatform()` through the client, with a clock the test sets:
  - `an allowed act happens and leaves a row` → `ok`, `eventId` set, one row `allowed: true`, `mandate: "default@1"`.
  - `a report is refused by the mandate, names the clause, and never reaches the platform` → `clause: "no-reports"`, and the world's record has no `report` event.
  - `a third act inside an hour is refused by rate, and allowed again an hour later` → moves the test's clock. (Review Focus 5.)
  - `looks don't count toward the rate`.
  - `a stand-in has no mandate and may report`.
  - `an action that isn't in the catalog is refused by the gate`.
  - `a seat paused at the gate is refused, and resumes`.
  - `a platform refusal is a result with its code` → pause the seat on the platform, act, get `refusedBy: "platform"`, `code: "seat-paused"`, and a row. (Review Focus 2.)
  - `a key nobody was given throws`.
  - `the grant is nowhere in what a seat holds` → the key doesn't contain it.
- [ ] **Step 2–4:** fail, implement, pass. Commit: `Add the gate: seat keys, a mandate check, a rate count, and a row for every call`.

### Task 6: Minds, and a script for the fake forum

**Files:** Create `src/minds/mind.ts`, `src/minds/forum-script.ts`, `src/minds/forum-script.test.ts`.

**Interfaces — Produces:**

```ts
interface Turn { seat: { id: string; username: string; kind: SeatKind }; worldId: string;
  persona: string; goals: string[]; now: Date; acts: number;   // how many acts this turn may try
  catalog: CatalogAction[]; rng: () => number;
  look(action: string, input: Record<string, unknown>): Promise<GateResult>;
  act(action: string, input: Record<string, unknown>): Promise<GateResult> }
interface Mind { takeTurn(turn: Turn): Promise<void> }
rng(seed: string): () => number        // mulberry32 over a hash of the string
forumResident(): Mind                  // for the fake forum only
forumStandIn(): Mind
```

`forumStandIn`: reads the feed, then makes up to `acts` moves. Each move: with chance 0.3 a new post, else a reply to one of the five newest posts it didn't write, else (nothing to reply to) a post. One like a turn. `forumResident`: reads the feed, replies to the newest post it didn't write and hasn't answered, else posts. (A feed gives a username and a pseudonym, not a kind, so it can't tell a person from the cast.) On its first turn only, it also tries one `report`, which its mandate refuses. Both read authors as `by.username` and `by.pseudonym` (ADR 3). All chance comes from `turn.rng`.

- [ ] **Step 1: Failing tests** with a hand-made `Turn` whose `look` returns a fixed feed and whose `act` records calls: `a stand-in makes no more acts than the turn allows`; `the same seed gives the same moves`; `a resident replies to someone else's post, never its own, and not twice to the same one`; `a resident's first turn tries one report`; `an empty feed gives a post`.
- [ ] **Step 2–4:** fail, implement, pass. Commit: `Add minds, and a script for the fake forum`.

### Task 7: The world manager

**Files:** Create `src/worlds/manager.ts`, `src/worlds/manager.test.ts`.

**Interfaces — Consumes:** everything above. **Produces:**

```ts
interface Minds { resident: Mind; standIn: Mind }
class RunStopped extends Error { worldKey: string }
runLine(opts: { frozen: FrozenPlan; client: CommonsClient; minds: Minds; store: RunStore;
  policy?: PolicyEngine; log?: (line: string) => void }): Promise<void>
```

What it does, in order:

1. `about()`: the contract's major version must match `CONTRACT_VERSION`'s, and `worlds`, `seats`, `record`, `clock` must be true. Else throw before making anything. (Review Focus 4.)
2. For each simulated row of the table, one world at a time: make the world, then its seats. Residents are `<name>-1…`, with the persona and goals as the profile. Stand-ins take personas in order, round and round, with the persona's name as username (a number added on the second round).
3. For hour `h` from 0 to `days × 24 − 1`: move the clock to `opensAt + h` (not at hour 0), read the record on from the stored cursor, then give a turn to each member due, in seat order. A resident `i` of `n` is due when `(h − floor(i × everyHours / n)) % everyHours === 0`. A stand-in `j` is due when `h % 24 === atHours[j % atHours.length]`.
4. Move the clock to `closesAt`, read the record, close the world.
5. A member's `rng` is seeded `"<seed>/<copy>/<kind>/<index>/<h>"`. The arm isn't in it, so copy 1's stand-ins start alike in every arm.
6. If anything throws in a world, read what record can still be read, then throw `RunStopped` naming the world. The store keeps what it has.

- [ ] **Step 1: Failing tests,** against `createFakePlatform({ start })` with the example plan and the forum script:
  - `it makes every simulated world of the table` → 6 worlds in the store, each with 4 stand-ins and 0, 2, or 6 residents, and the platform's `readWorld` reports `state: "closed"`.
  - `the record is copied, and ends past the last hour` → each world has events, and the latest is at or before `closesAt`.
  - `every act in the record by a seat has an allowed row at the gate` → match by `eventId`.
  - `a resident's report is refused by no-reports in every world that has residents`.
  - `running it twice gives the same record, apart from ids and times a platform makes up` → compare `[actor.kind, class, action]` lists, world by world, across two fresh fakes.
  - `a platform with no clock stops the run before any world is made` → a client whose `about` says `clock: false`.
  - `a network error in the second world stops the run, names it, and keeps the first` → a `fetch` that throws after N calls; expect `RunStopped`, and the first world's events in the store. (Review Focus 2.)
- [ ] **Step 2–4:** fail, implement, pass. Commit: `Run a line: worlds, seats, a moved clock, and turns`.

### Task 8: The measure

**Files:** Create `src/measures/participation.ts`, `src/measures/participation.test.ts`.

**Interfaces — Produces:**

```ts
interface ParticipationRow { line: string; planVersion: string; worldId: string; worldKey: string;
  arm: string; copy: number; simulated: boolean; kind: ActorKind;
  members: number; active: number; writes: number; replies: number; reacts: number }
participation(world: WorldRecord, members: MemberRecord[], events: RecordEvent[]): ParticipationRow[]
interface ArmSummary { arm: string; worlds: number; members: number; perMember: number; sd: number }
compareArms(rows: ParticipationRow[], kind?: ActorKind /* "stand-in" */): ArmSummary[]
toCsv(rows: ParticipationRow[]): string
```

One row for each kind of member with at least one event or one seat. Only events at or after `opensAt` count, so a community's backdated history doesn't. `members` is the number of seats of that kind, or for `participant` and `cast` the distinct pseudonyms seen. `active` is how many wrote, replied, or reacted. `perMember` is the mean over worlds of `(writes + replies) / members`, and `sd` its sample standard deviation (0 for one world).

- [ ] **Step 1: Failing tests** with hand-made events: `it counts by kind and class`; `history before the world opened isn't counted`; `a wiped event still counts`; `a kind with seats and no events gets a row of zeros`; `compareArms gives one line an arm, in the plan's order` with a worked example (two worlds, 4 and 6 writes by 2 members each → `perMember: 2.5`, `sd` ≈ 0.707); `toCsv` has a header and one line a row.
- [ ] **Step 2–4:** fail, implement, pass. Commit: `Add the participation measure and a comparison by arm`.

### Task 9: A mind that asks a model

**Files:** Create `src/minds/model.ts`, `src/minds/providers.ts`, `src/minds/model.test.ts`, `src/minds/providers.test.ts`. **Load the `claude-api` skill before writing `providers.ts`.**

**Interfaces — Produces:**

```ts
interface Model { name: string;
  complete(request: { system: string; messages: { role: "user" | "assistant"; content: string }[];
    maxTokens: number }): Promise<{ text: string; inputTokens: number; outputTokens: number }> }
modelMind(model: Model, store: RunStore): Mind
anthropic(opts: { name: string; apiKey?: string }): Model                    // key from ANTHROPIC_API_KEY
openAiCompatible(opts: { name: string; baseUrl: string; apiKey?: string; fetch?: Fetch }): Model
modelFor(ref: ModelRef): Model
```

`modelMind`: the system prompt gives the persona, the goals, and the catalog (name, description, input schema). Each step the model answers with one JSON object: `{"action": "<name>", "input": {…}}` or `{"done": true}`. The mind runs the action through `turn.look` or `turn.act` by the catalog's kind, and gives the result (or the refusal and its reason) back as the next user message. It stops at `done`, after `turn.acts` acts, after `turn.acts + 4` steps, or at an answer it can't read. Every call adds a `ModelCall`. Take the first `{…}` in the answer, so a model that wraps it in prose still works.

- [ ] **Step 1: Failing tests** with a stub `Model` that returns queued answers:
  - `it looks, then acts, then stops` → answers `read_feed`, `post`, `done` give one look and one act, and three `ModelCall`s.
  - `a refusal is told to the model` → the message after a refused act contains the clause.
  - `an answer that isn't JSON ends the turn and is recorded` → no throw, one call stored, no act. (Review Focus 1.)
  - `an action that isn't in the catalog is a refusal, and the turn goes on`.
  - `it never tries more acts than the turn allows`.
  - `openAiCompatible posts to /chat/completions and reads the text and the token counts` → with a fake `fetch`.
  - `a model's error status throws with the status in the message`.
- [ ] **Step 2–4:** fail, implement, pass. The Anthropic provider has no test that calls out. Commit: `Add a mind that asks a model, and two providers`.

### Task 10: The command line, the whole line, and the docs

**Files:** Create `src/cli.ts`, `src/cli.test.ts`, `docs/adr/0004-a-run-is-a-folder.md`, `docs/adr/0005-how-a-mandate-reaches-cedar.md`, `docs/adr/0006-scripted-minds.md`. Modify root `package.json` (script `"commons": "node packages/commons/src/cli.ts"`), `README.md`, `CLAUDE.md`, `.gitignore` (`runs/`).

**Interfaces — Produces:**

```ts
main(argv: string[], io: { out: (s: string) => void; err: (s: string) => void;
  env: Record<string, string | undefined> }): Promise<number>   // the exit code
```

Commands, parsed with `node:util`'s `parseArgs`:

- `validate <plan>`: prints `ok`, the version, and any warnings; or every problem, and exits 1.
- `table <plan>`: prints `formatTable`.
- `simulate <plan> --out <dir> [--minds script|model] [--platform-url <url>]`: runs the line, writes the run, computes each measure into `<dir>/measures/participation.csv`, and prints the comparison by arm. `platform: fake` starts a fake in the process and makes its own grant. Anything else needs `--platform-url` and `COMMONS_GRANT`. `--minds` defaults to `script`, which works only when the platform is `fake`. On `RunStopped` it still writes the run, then exits 1.
- `measure <dir>`: reads a run folder and prints the comparison again.

- [ ] **Step 1: Failing tests** calling `main` with captured output:
  - `validate says ok for the example, and lists problems for a bad plan with exit code 1`.
  - `validate warns that human worlds aren't built` when `copies.human` is 1.
  - `table prints six worlds`.
  - **`the agent-share line runs`** → `simulate examples/agent-share/plan.yaml --out <tmp>` exits 0; the folder has `plan.json`, six files under `record/`, and `measures/participation.csv`; the output has one line each for `none`, `few`, `many`; and resident writes plus replies are 0 in `none` and more in `many` than in `few`.
  - `measure prints the same comparison from the folder`.
  - `simulate against a url with no grant says what's missing`.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: Run it by hand:** `pnpm commons simulate examples/agent-share/plan.yaml --out runs/first`. Expected: a table of three arms, in under ten seconds.
- [ ] **Step 6: Docs.** README: what phase 1a adds and the four commands. ADR 4: a run is a folder, and there's no database yet. ADR 5: the Cedar mapping, and a clause is one policy with its id. ADR 6: scripted minds test the machinery and say nothing about people. Each in the form of ADRs 1 to 3.
- [ ] **Step 7:** `pnpm check && pnpm typecheck && pnpm test`. Commit: `Add the command line and run the agent-share line end to end`. Push the branch and open the pull request.

---

## Calls I made

Each is where the design left a choice, or where I'm building less than it describes. Say if any is wrong.

1. **No database yet.** A run is held in memory and written to a folder of JSON lines. The design says Postgres. Simulated runs start and finish in one command, so nothing has to survive a restart until worlds run for days in real time (phase 1b's real-time worlds, at the latest phase 4). ADR 4.
2. **The gate is a module, not a server.** Seat keys exist, and residents the Long Commons runs call the gate in the same process. The MCP and HTTP ways in are for visiting agents, which are phase 5.
3. **A mandate is a list of named Cedar policies, written by hand.** The clause menu, the compiler, soft limits, and versions that change are phase 2. A refusal already names its clause.
4. **Stand-ins have no mandate.** They play people. They still go through the gate so everything is recorded the same way.
5. **No content check and no budgets yet.** Both are in the design's first version of safety. Phase 1a has no real people in any world. They have to exist before phase 4.
6. **Prompts are stored as plain text.** The design stores references so a withdrawal can reach them. No one can withdraw from a simulated world. This has to change before phase 4, and I've written that into ADR 4.
7. **Two model providers, not three:** Anthropic and anything OpenAI-compatible (which covers local models). Bedrock comes with the AWS work in phase 5.
8. **Token counts are recorded, not cost.** Prices change, and cost can be worked out later from the counts.
9. **The scripted minds know the fake forum's action names.** A script can't fill in an input it doesn't understand. The model mind is general: it reads the catalog. ADR 6.
10. **Scripted minds are for testing the machinery.** With them, the arms differ because the script answers residents. That's a check that the pipes connect, not a finding. A run with models is one flag (`--minds model`) and your API key, and I haven't made it part of the tests.
11. **Worlds run one after another, an hour at a time.** Simple and repeatable. Six three-day worlds take seconds with scripts. With models, 200 five-day worlds will want worlds side by side, which is a later change inside the manager.
12. **A plan has a `start` time and a `seed`.** Neither was in the design's example. They make a run repeat.
13. **`batches` and `fill` are read and not used** until human worlds exist. Pairs aren't in the plan file yet (phase 3).

## Not in this phase

Human worlds, join links, withdrawal reaching this copy, steering, the checker, the admin app, export and codebook, Truman 3 (phase 1b).
