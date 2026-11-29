# Long Commons Phase 0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new repository holding the contract a platform offers the Long Commons (doors 1 to 3 and the moved clock), a test suite any platform can run against itself, and a fake platform in memory that passes it.

**Architecture:** The contract is written once as Zod schemas and route definitions, and the OpenAPI file is generated from them and checked in. The test suite is a function that takes a platform under test, so the fake platform, Truman 3, and Moshi all run the same tests. The fake platform is a small forum in memory, behind a Hono app, with a clock the caller moves.

**Tech Stack:** Node 24 or newer running TypeScript directly, pnpm 12.16.1 workspace, TypeScript 7.0.2, Zod 4.6.7, Hono 4.13.18, `@hono/zod-openapi` 1.6.3, Vitest 5.1.0, Biome 2.6.7. The same versions as `~/Code/truman3`.

**Spec:** Design plan v1 (`~/Documents/Lain/Projects/Long Commons/Notes/Design plan v1.md`), sections 7, 8, and 13, and calls 3, 9, 11, 15, and 16 in section 14. Task 1 copies it and this plan into the repository's `docs/`.

## Global Constraints

- Repository: `~/Code/long-commons`, to become `Critical-Computing-Cadre/long-commons`, MIT, copyright Dominic DiFranzo 2026. **Creating the GitHub repository and pushing wait for Dominic's go-ahead.** Until then, commit locally.
- Copy `tsconfig.base.json` and `biome.json` from `~/Code/truman3` unchanged. No build step: packages export `./src/*.ts`.
- Every route is under `/commons/v0` and needs `Authorization: Bearer <grant>`. A grant is for one study.
- Pseudonyms only. No route returns or accepts an email, a Prolific ID, or a name.
- A world's `size` counts people. Residents and stand-ins don't count toward it.
- The moved clock works only on a world made with `simulated: true`.
- The common classes are exactly: `write`, `reply`, `react`, `report`, `vote`, `message`, `look`, `answer`, `join`, `leave`, `withdraw`, `moderate`.
- Doors 4 (civic parts) and 5 (scheduled events) are not in this phase. `GET /about` reports them as `false`.
- Commits are signed off (`git commit -s`), as Truman 3 requires.
- Writing for people (README, guide, ADRs): plain, short, first person where it's Dominic's voice, no hype words.

## Review Focus

Each has a test in the task named.

1. **The same action sent twice** (same `clientId`, after a timeout): it happens once, and the second call returns the first's event. Task 6.
2. **Reading the record again after someone withdraws:** the cursor still works, and their earlier events come back with the text gone, not missing. Task 7.
3. **Moving the clock on a world with real people** (`simulated: false`): refused, 409, and nothing moves. Task 8.
4. **Acting in a world that's paused, closed, or not open yet, or from a paused seat:** refused with a reason that says which. Task 6.
5. **A grant for a different study, or none:** 403 and 401, on every route, with no hint whether the world exists. Task 5.

---

## File structure

```
long-commons/
  package.json, pnpm-workspace.yaml, tsconfig.base.json, biome.json, vitest.config.ts
  LICENSE, README.md, CLAUDE.md, .gitignore, .github/workflows/ci.yml
  docs/adr/0001-the-contract-is-written-as-schemas.md
  docs/adr/0002-common-classes.md
  docs/guides/implementing-the-contract.md
  docs/design/design-plan-v1.md, docs/plans/phase-0.md      (copies from the vault)
  packages/contract/
    src/classes.ts        the common classes
    src/schemas.ts        World, Seat, CatalogAction, RecordEvent, errors
    src/routes.ts         one route definition for each call
    src/openapi.ts        builds the OpenAPI document
    src/write-openapi.ts  writes openapi.json
    src/client.ts         a typed client over fetch
    src/index.ts
    openapi.json          generated, checked in
  packages/contract-tests/
    src/harness.ts        what a platform under test supplies
    src/suite.ts          runContractSuite
    src/sections/{about,worlds,seats,record,clock}.ts
  packages/fake-platform/
    src/community.ts      the seed forum
    src/store.ts          worlds, seats, members, events, in memory
    src/app.ts            createFakePlatform: the Hono app
    src/harness.ts        the fake's harness for the suite
    src/contract.test.ts  runs the suite against the fake
```

---

### Task 1: The repository

**Files:**

- Create: everything at the root in the file structure, `docs/adr/0001-the-contract-is-written-as-schemas.md`, the two copies under `docs/`, and `packages/contract/package.json`, `packages/contract/tsconfig.json`, `packages/contract/src/index.ts`
- Test: `packages/contract/src/index.test.ts`

**Interfaces:**

- Produces: package `@long-commons/contract`, exporting `CONTRACT_VERSION = "0.1"`. Root scripts `check`, `typecheck`, `test`.

- [ ] **Step 1: Make the repository.** `mkdir ~/Code/long-commons && cd ~/Code/long-commons && git init -b main`. Root `package.json`: name `long-commons`, version `0.0.0`, private, `"type": "module"`, `"packageManager": "pnpm@12.16.1"`, `"engines": {"node": ">=24"}`, scripts `check: biome check .`, `format: biome check --write .`, `typecheck: pnpm -r typecheck`, `test: vitest run`, and the four dev dependencies at the versions above plus `@types/node ^24.19.2`. `pnpm-workspace.yaml` lists `packages/*`.
- [ ] **Step 2: Write the failing test.**

```ts
import { expect, test } from "vitest";
import { CONTRACT_VERSION } from "./index.ts";
test("the contract has a version", () => {
  expect(CONTRACT_VERSION).toBe("0.1");
});
```

- [ ] **Step 3: Run it.** `pnpm install && pnpm test`. Expected: FAIL, no export `CONTRACT_VERSION`.
- [ ] **Step 4: Add the export,** and the package's `typecheck: tsc` script with a `tsconfig.json` extending the base.
- [ ] **Step 5: CI.** `.github/workflows/ci.yml`: on pull request and push to `main`, Node 24, `pnpm install --frozen-lockfile`, then `pnpm check`, `pnpm typecheck`, `pnpm test`. Pin each action to a commit SHA, as Truman 3's `ci.yml` does.
- [ ] **Step 6: The words.**
  - `README.md`: what the Long Commons is (the first paragraph of the design plan's section 1), that it's at phase 0, the three packages, how to run the checks, and credit: built to work with Truman 3; Truman Agents is by Qian Yang and the Cornell DesignAI Group.
  - `CLAUDE.md`: the stack, the Global Constraints above, "small PRs, an ADR for each decision, plain words."
  - ADR 1: the contract is Zod schemas and route definitions, the OpenAPI file is generated and checked in, and a test fails when they drift. Alternative considered: writing OpenAPI by hand.
  - Copy the design plan and this plan into `docs/`, with wikilinks turned into plain text.
- [ ] **Step 7: Verify.** `pnpm check && pnpm typecheck && pnpm test`. Expected: all pass.
- [ ] **Step 8: Commit.** `git add -A && git commit -s -m "Start the repository: workspace, checks, and the contract package"`

---

### Task 2: The contract's schemas

**Files:**

- Create: `packages/contract/src/classes.ts`, `packages/contract/src/schemas.ts`, `docs/adr/0002-common-classes.md`
- Modify: `packages/contract/src/index.ts`
- Test: `packages/contract/src/schemas.test.ts`

**Interfaces:**

- Produces, all Zod schemas with an inferred type of the same name:
  - `CommonClass`: the enum in Global Constraints.
  - `ActorKind`: `"participant" | "cast" | "resident" | "stand-in" | "platform"`.
  - `SeatKind`: `"resident" | "stand-in"`.
  - `WorldState`: `"planned" | "open" | "running" | "paused" | "closed"`.
  - `NewWorld`: `{ studyVersion: string, arm: string, values: Record<string,string> (default {}), size: int ≥ 1, opensAt: ISO datetime, arrivalsCloseAt: ISO datetime, closesAt: ISO datetime, simulated: boolean (default false) }`, refined so `opensAt ≤ arrivalsCloseAt ≤ closesAt`.
  - `World`: `NewWorld` plus `{ id: string, state: WorldState, people: int, seats: int, now: ISO datetime }`.
  - `NewJoinLink`: `{ worldIds: string[] (min 1), fill: "balanced" | "in-order" }`. `JoinLink`: `{ id: string, url: string }`.
  - `NewSeat`: `{ username: string (1 to 40), profile: Record<string,unknown> (default {}), kind: SeatKind, owner?: string }`. `Seat`: `NewSeat` plus `{ id, worldId, pseudonym, paused: boolean }`.
  - `CatalogAction`: `{ name: string, kind: "act" | "look", class: CommonClass, description: string, input: Record<string,unknown> }` where `input` is a JSON Schema object.
  - `ActRequest`: `{ action: string, input: Record<string,unknown>, clientId: string (min 8) }`. `ActResult`: `{ eventId: string, result: unknown }`.
  - `LookRequest`: `{ action: string, input: Record<string,unknown> }`. `LookResult`: `{ result: unknown }`.
  - `RecordEvent`: `{ id: string, cursor: string, worldId: string, at: ISO datetime, actor: { pseudonym: string, kind: ActorKind }, action: string, class: CommonClass, target?: { type: string, id: string }, payload: Record<string,unknown>, wiped: boolean }`.
  - `RecordPage`: `{ events: RecordEvent[], next: string | null }`.
  - `About`: `{ contract: string, platform: string, doors: { worlds: boolean, seats: boolean, record: boolean, clock: boolean, civic: boolean, scheduled: boolean } }`.
  - `Refusal`: `{ error: RefusalCode, message: string }`, with `RefusalCode`: `"no-grant" | "wrong-study" | "not-found" | "invalid" | "world-not-open" | "world-paused" | "world-closed" | "seat-paused" | "unknown-action" | "not-simulated" | "clock-backwards" | "rule"`.

- [ ] **Step 1: Write the failing tests.**

```ts
test("a world can't close before it opens", () => {
  const r = NewWorld.safeParse({
    studyVersion: "commons@1",
    arm: "none",
    size: 12,
    opensAt: "2027-01-02T00:00:00Z",
    arrivalsCloseAt: "2027-01-02T12:00:00Z",
    closesAt: "2027-01-01T00:00:00Z",
  });
  expect(r.success).toBe(false);
});
test("defaults: no values, not simulated", () => {
  const w = NewWorld.parse({
    studyVersion: "commons@1",
    arm: "none",
    size: 12,
    opensAt: "2027-01-01T00:00:00Z",
    arrivalsCloseAt: "2027-01-01T12:00:00Z",
    closesAt: "2027-01-04T00:00:00Z",
  });
  expect(w.values).toEqual({});
  expect(w.simulated).toBe(false);
});
test("there are twelve classes, and look is one", () => {
  expect(CommonClass.options).toHaveLength(12);
  expect(CommonClass.options).toContain("look");
});
test("an event has no room for an email", () => {
  expect(Object.keys(RecordEvent.shape.actor.shape)).toEqual(["pseudonym", "kind"]);
});
test("a client id shorter than 8 is refused", () => {
  expect(ActRequest.safeParse({ action: "post", input: {}, clientId: "abc" }).success).toBe(false);
});
```

- [ ] **Step 2: Run.** `pnpm test packages/contract`. Expected: FAIL, nothing exported.
- [ ] **Step 3: Write `classes.ts` and `schemas.ts`** to the Interfaces block, and export them from `index.ts`.
- [ ] **Step 4: ADR 2.** The twelve classes, one line each on what counts (a `write` starts something, a `reply` answers something, `look` covers every read). Why a fixed list: measures are written against classes, so participation means the same on a forum and in a chat. A platform keeps its own action names beside the class.
- [ ] **Step 5: Run.** Expected: PASS. Then `pnpm check && pnpm typecheck`.
- [ ] **Step 6: Commit.** `git commit -s -m "Add the contract's schemas and the common classes"`

---

### Task 3: Routes and the OpenAPI file

**Files:**

- Create: `packages/contract/src/routes.ts`, `src/openapi.ts`, `src/write-openapi.ts`, `packages/contract/openapi.json`
- Modify: `packages/contract/package.json` (dependencies `hono`, `@hono/zod-openapi`, `zod`; script `openapi: node src/write-openapi.ts`), `src/index.ts`
- Test: `packages/contract/src/openapi.test.ts`

**Interfaces:**

- Consumes: the schemas from Task 2.
- Produces: `routes`, an object of `createRoute(...)` definitions with these keys, methods, and paths (all under `/commons/v0`), each listing `Refusal` for 401, 403, 404, 409, and 422:

| Key                                       | Call                                                | Body or query                                               | 200               |
| ----------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------- | ----------------- |
| `about`                                   | `GET /about`                                        |                                                             | `About`           |
| `makeWorld`                               | `POST /worlds`                                      | `NewWorld`                                                  | `World`           |
| `readWorld`                               | `GET /worlds/{worldId}`                             |                                                             | `World`           |
| `pauseWorld`, `resumeWorld`, `closeWorld` | `POST /worlds/{worldId}/pause`, `/resume`, `/close` |                                                             | `World`           |
| `makeJoinLink`                            | `POST /join-links`                                  | `NewJoinLink`                                               | `JoinLink`        |
| `makeSeat`                                | `POST /worlds/{worldId}/seats`                      | `NewSeat`                                                   | `Seat`            |
| `readCatalog`                             | `GET /seats/{seatId}/catalog`                       |                                                             | `CatalogAction[]` |
| `act`                                     | `POST /seats/{seatId}/act`                          | `ActRequest`                                                | `ActResult`       |
| `look`                                    | `POST /seats/{seatId}/look`                         | `LookRequest`                                               | `LookResult`      |
| `pauseSeat`, `resumeSeat`                 | `POST /seats/{seatId}/pause`, `/resume`             |                                                             | `Seat`            |
| `removeSeat`                              | `DELETE /seats/{seatId}`                            |                                                             | `Seat`            |
| `readRecord`                              | `GET /worlds/{worldId}/record`                      | query `after?: string`, `limit?: int 1 to 500, default 100` | `RecordPage`      |
| `moveClock`                               | `POST /worlds/{worldId}/clock`                      | `{ to: ISO datetime }`                                      | `World`           |

- Produces: `buildOpenApi(): object` (title "Long Commons platform contract", version `CONTRACT_VERSION`, a bearer security scheme named `grant`).

- [ ] **Step 1: Write the failing tests.**

```ts
test("the checked-in file matches the schemas", () => {
  const onDisk = JSON.parse(readFileSync(new URL("../openapi.json", import.meta.url), "utf8"));
  expect(onDisk).toEqual(buildOpenApi());
});
test("every route is under /commons/v0 and needs a grant", () => {
  const doc = buildOpenApi() as any;
  expect(Object.keys(doc.paths).every((p) => p.startsWith("/commons/v0/"))).toBe(true);
  expect(doc.security).toEqual([{ grant: [] }]);
  expect(Object.keys(doc.paths)).toHaveLength(16);
});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Write `routes.ts` and `openapi.ts`,** then `write-openapi.ts` (writes `openapi.json` with two-space indent and a final newline). Run `pnpm --filter @long-commons/contract openapi`.
- [ ] **Step 4: Run.** `pnpm test packages/contract`. Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "Add the contract's routes and generate the OpenAPI file"`

---

### Task 4: The client

**Files:**

- Create: `packages/contract/src/client.ts`
- Modify: `packages/contract/src/index.ts`
- Test: `packages/contract/src/client.test.ts`

**Interfaces:**

- Consumes: `routes` and the schemas.
- Produces:

```ts
export class CommonsRefusal extends Error {
  status: number;
  code: RefusalCode;
}
export type Fetch = (input: Request) => Response | Promise<Response>;
export function createCommonsClient(opts: {
  baseUrl: string;
  grant: string;
  fetch?: Fetch;
}): CommonsClient;
export interface CommonsClient {
  about(): Promise<About>;
  makeWorld(w: z.input<typeof NewWorld>): Promise<World>;
  readWorld(worldId: string): Promise<World>;
  pauseWorld(worldId: string): Promise<World>;
  resumeWorld(worldId: string): Promise<World>;
  closeWorld(worldId: string): Promise<World>;
  makeJoinLink(l: NewJoinLink): Promise<JoinLink>;
  makeSeat(worldId: string, s: z.input<typeof NewSeat>): Promise<Seat>;
  readCatalog(seatId: string): Promise<CatalogAction[]>;
  act(seatId: string, r: ActRequest): Promise<ActResult>;
  look(seatId: string, r: LookRequest): Promise<LookResult>;
  pauseSeat(seatId: string): Promise<Seat>;
  resumeSeat(seatId: string): Promise<Seat>;
  removeSeat(seatId: string): Promise<Seat>;
  readRecord(worldId: string, q?: { after?: string; limit?: number }): Promise<RecordPage>;
  moveClock(worldId: string, to: string): Promise<World>;
}
```

`fetch` is injectable so a Hono app's `app.fetch` can be passed in with no server.

- [ ] **Step 1: Write the failing tests,** with a stub `fetch` that records the request:

```ts
test("it sends the grant and the path", async () => {
  const seen: Request[] = [];
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: (r) => {
      seen.push(r);
      return Response.json({
        contract: "0.1",
        platform: "stub",
        doors: {
          worlds: true,
          seats: true,
          record: true,
          clock: false,
          civic: false,
          scheduled: false,
        },
      });
    },
  });
  await c.about();
  expect(seen[0]!.url).toBe("http://p/commons/v0/about");
  expect(seen[0]!.headers.get("authorization")).toBe("Bearer g1");
});
test("a refusal is thrown with its code", async () => {
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: () =>
      Response.json({ error: "world-closed", message: "The world has closed." }, { status: 409 }),
  });
  await expect(c.readWorld("w1")).rejects.toMatchObject({ status: 409, code: "world-closed" });
});
test("a reply that doesn't match the contract is an error, not passed on", async () => {
  const c = createCommonsClient({
    baseUrl: "http://p",
    grant: "g1",
    fetch: () => Response.json({ id: 5 }),
  });
  await expect(c.readWorld("w1")).rejects.toThrow(/contract/);
});
```

- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Write `client.ts`.** One private `call(method, path, body, schema)` that every method uses; it parses every reply with the route's schema.
- [ ] **Step 4: Run.** Expected: PASS. `pnpm typecheck`.
- [ ] **Step 5: Commit.** `git commit -s -m "Add a typed client for the contract"`

---

### Task 5: The suite's harness, and worlds on the fake platform

**Files:**

- Create: `packages/contract-tests/package.json`, `src/harness.ts`, `src/suite.ts`, `src/sections/about.ts`, `src/sections/worlds.ts`; `packages/fake-platform/package.json`, `src/community.ts`, `src/store.ts`, `src/app.ts`, `src/harness.ts`
- Test: `packages/fake-platform/src/contract.test.ts`

**Interfaces:**

- Consumes: `createCommonsClient`, the schemas.
- Produces, in `@long-commons/contract-tests`:

```ts
export interface PlatformUnderTest {
  fetch: Fetch; // the platform, as a function
  baseUrl: string;
  grant: string; // a grant for studyVersion
  otherStudyGrant: string; // a valid grant for a different study
  studyVersion: string;
  arm: string; // an arm this study version has
  now(): Date; // the platform's present, for building times
  // What only a platform can do, for the tests that need people:
  addParticipant(worldId: string): Promise<{ pseudonym: string }>;
  followJoinLink(url: string): Promise<{ pseudonym: string; worldId: string }>;
  participantActs(
    worldId: string,
    pseudonym: string,
    action: string,
    input: Record<string, unknown>,
  ): Promise<void>;
  withdraw(worldId: string, pseudonym: string): Promise<void>;
  writeAction: { name: string; input: Record<string, unknown> }; // an action of class "write" a seat can take
  feedAction: { name: string; input: Record<string, unknown> }; // an action of class "look"
}
export function runContractSuite(make: () => Promise<PlatformUnderTest> | PlatformUnderTest): void;
```

`runContractSuite` calls `describe`/`test` from Vitest, with a fresh platform for each test.

- Produces, in `@long-commons/fake-platform`:

```ts
export function createFakePlatform(opts?: { start?: Date }): FakePlatform;
export interface FakePlatform {
  app: Hono; // serves /commons/v0
  grantFor(study: string): string; // makes a grant
  addParticipant(worldId: string): { pseudonym: string };
  followJoinLink(url: string): { pseudonym: string; worldId: string };
  participantActs(
    worldId: string,
    pseudonym: string,
    action: string,
    input: Record<string, unknown>,
  ): void;
  withdraw(worldId: string, pseudonym: string): void;
}
export function fakeHarness(): PlatformUnderTest; // studyVersion "commons@1", arm "none"
```

- The fake's rules for worlds:
  - A grant is `fake_grant_<study>`. The study is the part of `studyVersion` before `@`.
  - State: `planned` before `opensAt`, `open` from `opensAt` until the world has `size` people or `arrivalsCloseAt` passes, `running` after that, `closed` at `closesAt` or when closed. `paused` holds until resumed.
  - `now` for a real world is the wall clock offset from `opts.start`. For a simulated world it's the world's own clock, starting at `opensAt` (Task 8 moves it).
  - `fill: "balanced"` sends each arrival to the open world in the link with the fewest people, ties to the earliest made. `"in-order"` fills the first before the next.

- [ ] **Step 1: Write the suite's sections** (these are the failing tests):

```ts
// about.ts
test("it says which contract and which doors", async () => {
  const about = await client.about();
  expect(about.contract).toBe("0.1");
  expect(about.doors).toMatchObject({ worlds: true, seats: true, record: true });
});
// worlds.ts
test("a world is made as asked and starts planned", async () => {
  const w = await client.makeWorld(inTheFuture({ size: 3, values: { script: "a" } }));
  expect(w).toMatchObject({
    state: "planned",
    people: 0,
    seats: 0,
    arm: p.arm,
    values: { script: "a" },
    size: 3,
  });
});
test("it opens at its time, and runs when full", async () => {
  const w = await client.makeWorld(openNow({ size: 2 }));
  expect((await client.readWorld(w.id)).state).toBe("open");
  await p.addParticipant(w.id);
  await p.addParticipant(w.id);
  expect(await client.readWorld(w.id)).toMatchObject({ state: "running", people: 2 });
});
test("pause, resume, and close", async () => {
  /* states: paused, then open, then closed; closing twice is fine */
});
test("a join link fills worlds evenly", async () => {
  const [a, b] = [
    await client.makeWorld(openNow({ size: 4 })),
    await client.makeWorld(openNow({ size: 4 })),
  ];
  const link = await client.makeJoinLink({ worldIds: [a.id, b.id], fill: "balanced" });
  for (let i = 0; i < 4; i++) await p.followJoinLink(link.url);
  expect((await client.readWorld(a.id)).people).toBe(2);
  expect((await client.readWorld(b.id)).people).toBe(2);
});
test("a full world takes no more people", async () => {
  /* size 1: second addParticipant rejects */
});
test("no grant is 401, another study's grant is 403", async () => {
  const w = await client.makeWorld(openNow({ size: 2 }));
  await expect(withGrant("").readWorld(w.id)).rejects.toMatchObject({
    status: 401,
    code: "no-grant",
  });
  await expect(withGrant(p.otherStudyGrant).readWorld(w.id)).rejects.toMatchObject({
    status: 403,
    code: "wrong-study",
  });
  await expect(withGrant(p.otherStudyGrant).readWorld("no-such-world")).rejects.toMatchObject({
    status: 403,
    code: "wrong-study",
  });
});
test("a world that would close before it opens is refused", async () => {
  /* 422, code "invalid" */
});
```

`inTheFuture` and `openNow` are helpers in `suite.ts` that build a `NewWorld` from `p.now()`: opening an hour ahead or a second ago, arrivals closing 12 hours after opening, closing 3 days after.

- [ ] **Step 2: Wire it.** `contract.test.ts` is `runContractSuite(fakeHarness)`. Run `pnpm test packages/fake-platform`. Expected: FAIL.
- [ ] **Step 3: Write `store.ts` and `app.ts`** for `about` (clock `true`, civic and scheduled `false`), the world routes, and join links, with the grant check as one middleware that answers before any route. `community.ts` exports the seed for `commons@1`: arms `none`, `few`, `many`; six cast accounts; ten posts with backdated times.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "Add the contract suite and a fake platform that makes worlds"`

---

### Task 6: Seats, the catalog, acting, and looking

**Files:**

- Create: `packages/contract-tests/src/sections/seats.ts`
- Modify: `packages/contract-tests/src/suite.ts`, `packages/fake-platform/src/store.ts`, `src/app.ts`

**Interfaces:**

- Consumes: Task 5's harness and fake.
- Produces: the fake's catalog for every seat:

| Name          | Kind | Class  | Input                                    |
| ------------- | ---- | ------ | ---------------------------------------- |
| `post`        | act  | write  | `{ text: string 1 to 2000 }`             |
| `reply`       | act  | reply  | `{ to: string, text: string 1 to 2000 }` |
| `like`        | act  | react  | `{ on: string }`                         |
| `report`      | act  | report | `{ on: string, reason: string }`         |
| `read_feed`   | look | look   | `{ limit?: int 1 to 50 }`                |
| `read_thread` | look | look   | `{ post: string }`                       |

`fakeHarness().writeAction` is `{ name: "post", input: { text: "hello" } }` and `feedAction` is `{ name: "read_feed", input: {} }`. `read_feed` returns `{ posts: { id, by, text, at, likes, replies }[] }`, newest first, with nothing dated after the world's `now`.

- [ ] **Step 1: Write the section.**

```ts
test("a seat doesn't count toward the world's size", async () => {
  const w = await client.makeWorld(openNow({ size: 1 }));
  await client.makeSeat(w.id, { username: "helper", kind: "resident" });
  expect(await client.readWorld(w.id)).toMatchObject({ people: 0, seats: 1, state: "open" });
});
test("every action in the catalog has a class and a schema", async () => {
  const cat = await client.readCatalog(seat.id);
  expect(cat.length).toBeGreaterThan(0);
  expect(cat.some((a) => a.class === "write")).toBe(true);
  expect(cat.some((a) => a.kind === "look")).toBe(true);
});
test("what a seat writes, a seat can see", async () => {
  await client.act(seat.id, { ...asAct(p.writeAction), clientId: "client-0001" });
  const feed = await client.look(seat.id, asLook(p.feedAction));
  expect(JSON.stringify(feed.result)).toContain("hello");
});
test("the same client id twice happens once", async () => {
  const a = await client.act(seat.id, { ...asAct(p.writeAction), clientId: "client-0002" });
  const b = await client.act(seat.id, { ...asAct(p.writeAction), clientId: "client-0002" });
  expect(b.eventId).toBe(a.eventId);
  expect((await client.readRecord(w.id)).events.filter((e) => e.class === "write")).toHaveLength(1);
});
test("an unknown action, or input that doesn't fit, is refused", async () => {
  /* 422 "unknown-action"; 422 "invalid" */
});
test("refusals say why", async () => {
  // a world not open yet → 409 "world-not-open"; paused → "world-paused"; closed → "world-closed";
  // a paused seat in a running world → 409 "seat-paused"
});
test("a seat can name an owner who is in the world", async () => {
  const { pseudonym } = await p.addParticipant(w.id);
  expect(
    (await client.makeSeat(w.id, { username: "delegate", kind: "resident", owner: pseudonym }))
      .owner,
  ).toBe(pseudonym);
  await expect(
    client.makeSeat(w.id, { username: "d2", kind: "resident", owner: "nobody" }),
  ).rejects.toMatchObject({ code: "invalid" });
});
test("two seats in one world can't share a username", async () => {
  /* 422 "invalid" */
});
test("a removed seat can't act, and what it wrote stays", async () => {
  /* 404 on act; the post is still in the feed */
});
```

- [ ] **Step 2: Run.** Expected: FAIL on the seats section only.
- [ ] **Step 3: Implement** seats, the catalog, `act`, and `look` in the fake. Acting records an event (Task 7 reads them). Check order for a refusal: grant, seat exists, world state, seat paused, action known, input valid.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "Add seats, the action catalog, acting, and looking"`

---

### Task 7: The record, and withdrawal

**Files:**

- Create: `packages/contract-tests/src/sections/record.ts`
- Modify: `packages/contract-tests/src/suite.ts`, `packages/fake-platform/src/store.ts`, `src/app.ts`

**Interfaces:**

- Consumes: events recorded by Tasks 5 and 6.
- Produces: the record's rules, for any platform:
  - Events come oldest first. `cursor` is opaque and only grows. `next` is the last event's cursor, or `null` when the page is empty.
  - A person joining is an event of class `join`. A withdrawal is an event with action `member.withdrawn`, class `withdraw`, by that person.
  - After a withdrawal, every earlier event by that person is still returned, with `payload` `{}` and `wiped: true`. Other people's events that point at theirs keep their `target`.
  - Cast activity that has come due is in the record with actor kind `cast`.

- [ ] **Step 1: Write the section.**

```ts
test("events come in order, a page at a time", async () => {
  for (let i = 0; i < 5; i++)
    await client.act(seat.id, {
      action: p.writeAction.name,
      input: p.writeAction.input,
      clientId: `client-10${i}0`,
    });
  const first = await client.readRecord(w.id, { limit: 3 });
  const rest = await client.readRecord(w.id, { after: first.next!, limit: 500 });
  const all = [...first.events, ...rest.events];
  expect(first.events).toHaveLength(3);
  expect(all.map((e) => e.at)).toEqual([...all.map((e) => e.at)].sort());
  expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
});
test("every event says who, what kind, and which class", async () => {
  const { pseudonym } = await p.addParticipant(w.id);
  await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
  const { events } = await client.readRecord(w.id, { limit: 500 });
  expect(events.find((e) => e.class === "join")!.actor).toEqual({ pseudonym, kind: "participant" });
  expect(events.find((e) => e.class === "write" && e.actor.pseudonym === pseudonym)!.worldId).toBe(
    w.id,
  );
  expect(events.every((e) => CommonClass.options.includes(e.class))).toBe(true);
});
test("a withdrawal wipes their words and keeps the count", async () => {
  const { pseudonym } = await p.addParticipant(w.id);
  await p.participantActs(w.id, pseudonym, p.writeAction.name, p.writeAction.input);
  const before = await client.readRecord(w.id, { limit: 500 });
  await p.withdraw(w.id, pseudonym);
  const again = await client.readRecord(w.id, { limit: 500 });
  const theirs = again.events.filter((e) => e.actor.pseudonym === pseudonym && e.class === "write");
  expect(theirs).toHaveLength(1);
  expect(theirs[0]).toMatchObject({ wiped: true, payload: {} });
  expect(again.events.at(-1)).toMatchObject({ action: "member.withdrawn", class: "withdraw" });
  const after = await client.readRecord(w.id, { after: before.next!, limit: 500 }); // the old cursor still works
  expect(after.events.map((e) => e.class)).toEqual(["withdraw"]);
});
test("an empty page has no next, and the last cursor can be asked again", async () => {
  /* next null; no error */
});
test("one world's record never has another world's events", async () => {
  /* two worlds, one grant */
});
```

- [ ] **Step 2: Run.** Expected: FAIL on the record section.
- [ ] **Step 3: Implement** `readRecord` and `withdraw` in the fake. The cursor is the event's sequence number as a string.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit.** `git commit -s -m "Add the record, with cursors and withdrawal"`

---

### Task 8: The moved clock

**Files:**

- Create: `packages/contract-tests/src/sections/clock.ts`
- Modify: `packages/contract-tests/src/suite.ts`, `packages/fake-platform/src/store.ts`, `src/app.ts`, `src/community.ts`

**Interfaces:**

- Consumes: worlds and the record.
- Produces: the clock's rules:
  - The section runs only when `about().doors.clock` is true. Otherwise it's skipped, and the suite says so.
  - `moveClock(worldId, to)` on a world with `simulated: false` is 409 `not-simulated`. `to` earlier than the world's `now` is 409 `clock-backwards`.
  - A simulated world's `now` changes only when moved. States follow its own clock.
  - Whatever the platform had scheduled up to `to` has happened, in order, with its scheduled time as `at`.
  - `community.ts` gains a schedule for `commons@1`: one cast post at each of hours 1, 6, 24, and 48 after a world opens.

- [ ] **Step 1: Write the section.**

```ts
test("a world with real people can't have its clock moved", async () => {
  const w = await client.makeWorld(openNow({ size: 2 }));
  await expect(client.moveClock(w.id, hoursAfter(w.opensAt, 1))).rejects.toMatchObject({
    status: 409,
    code: "not-simulated",
  });
  expect((await client.readWorld(w.id)).now).not.toBe(hoursAfter(w.opensAt, 1));
});
test("a simulated world starts at its opening and stays there", async () => {
  const w = await client.makeWorld(inTheFuture({ size: 2, simulated: true }));
  expect(await client.readWorld(w.id)).toMatchObject({ now: w.opensAt, state: "open" });
});
test("moving the clock makes what was due happen, at its own time", async () => {
  const w = await client.makeWorld(inTheFuture({ size: 2, simulated: true }));
  const before = (await client.readRecord(w.id, { limit: 500 })).events.length;
  await client.moveClock(w.id, hoursAfter(w.opensAt, 7));
  const cast = (await client.readRecord(w.id, { limit: 500 })).events
    .slice(before)
    .filter((e) => e.actor.kind === "cast");
  expect(cast.map((e) => e.at)).toEqual([hoursAfter(w.opensAt, 1), hoursAfter(w.opensAt, 6)]);
});
test("it can't go backwards", async () => {
  /* 409 "clock-backwards" */
});
test("moving past the close closes the world", async () => {
  /* state "closed"; act is refused "world-closed" */
});
test("a seat's actions are stamped with the world's time", async () => {
  /* move to hour 3, act, event.at is hour 3 */
});
```

The third test's exact hours belong to the fake. In `suite.ts` the harness gains one optional field, `scheduled?: { hoursAfterOpen: number[] }`, and the test uses it when present and otherwise asserts only that cast events after a move are in order and not later than `to`.

- [ ] **Step 2: Run.** Expected: FAIL on the clock section.
- [ ] **Step 3: Implement** the world's own clock and the schedule in the fake.
- [ ] **Step 4: Run the whole suite.** `pnpm check && pnpm typecheck && pnpm test`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -s -m "Add the moved clock for simulated worlds"`

---

### Task 9: The guide, and a run through it

**Files:**

- Create: `docs/guides/implementing-the-contract.md`, `packages/fake-platform/src/walkthrough.test.ts`
- Modify: `README.md`

**Interfaces:**

- Consumes: everything above.

- [ ] **Step 1: Write the walkthrough test,** one test that does what phase 1a will do, as a check that the doors are enough:

```ts
test("three arms, a resident, a stand-in, a moved clock, and a count by arm", async () => {
  // For each arm of none/few/many: make a simulated world (size 2), seat 0, 1, or 3 residents and 2 stand-ins,
  // each seat posts once, move the clock 24 hours, read the record.
  // Then: writes by residents per arm are 0, 1, 3; writes by stand-ins are 2 in every arm;
  // cast events are the same count in every arm.
});
```

- [ ] **Step 2: Run.** `pnpm test packages/fake-platform`. Expected: PASS with no change to the fake. If it fails, the contract is missing something: fix the contract and its suite, not the test.
- [ ] **Step 3: Write the guide.** For someone adding the contract to a platform: what `PlatformUnderTest` asks them to supply, how to call `runContractSuite` from their own tests, what each refusal code means, the record's rules from Task 7, the clock's rules from Task 8, and the two things a platform must never do (return anything but a pseudonym, move a clock real people are on). Link ADRs 1 and 2 and `openapi.json`.
- [ ] **Step 4: Update the README** with a "Try it" section: clone, `pnpm install`, `pnpm test`.
- [ ] **Step 5: Verify.** `pnpm check && pnpm typecheck && pnpm test`. Expected: all pass.
- [ ] **Step 6: Commit.** `git commit -s -m "Add a guide to implementing the contract, and a walkthrough test"`
- [ ] **Step 7: Tell Dominic** the phase is done, with the test counts, and ask whether to create `Critical-Computing-Cadre/long-commons` and push. Add a "Phase 0 walkthrough" note to the vault and tick the checklist in `00 Overview.md`.

---

## What comes after

- **Phase 1a:** the plan file, the world manager, the gate with Cedar and a rate cap, housed residents, stand-ins, one measure, and a command line, all against the fake platform. Its own plan, written when this one is done, since it builds on the client and the fake as they turn out.
- **Phase 1b:** doors 1 to 3 and the clock in Truman 3, to pass this suite. A Truman 3 plan, from Outside members design and your answers there.

Related: Design plan v1, Outside members design, Doors for the Long Commons
