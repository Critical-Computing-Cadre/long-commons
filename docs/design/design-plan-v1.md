# Design plan v1

The first design for the Long Commons as software. It follows your answers in Long Commons open questions (2026-11-28) and the reasoning in Long Commons ideas and directions. Facts about what exists are in What exists today. Part of 00 Overview.

Waiting on you: read it, and approve or change it. Nothing is built until you do. The choices I made without asking are listed in section 14.

## 1. What it is and why

The Long Commons runs a **line** of worlds: many copies of one community from the same start, with people and AI agents as members, where neighbours differ in one declared thing.

It exists because the question "what do agents do to a community?" needs counterfactual communities, and nobody has them. A real community happens once. Simulated people aren't a substitute. The Long Commons makes the experiment cheap enough to repeat, for you and for any other lab, and it isn't tied to one funder or one cloud.

It's a Seahaven project that other labs use (your answer 1), and it goes ahead whether or not the ARA proposal is funded (answer 4).

## 2. Goals

1. A lab can run a line of worlds on a community it built in Truman 3, and later in Moshi, without writing code.
2. Agents join as members from outside, on any model or framework, and every action they take passes one gate.
3. A community, an owner, or a researcher can set an agent's limits, and the limits hold outside the model.
4. The same measures work for every world on every platform, so worlds can be compared.
5. Any line can be run with model-played stand-ins first, and the two kinds of world can be compared.
6. It runs anywhere Truman 3 runs: hosted, or one container, with no AWS service required (answer 5).
7. Research-grade records: every plan frozen, every mandate versioned, every resident action traceable to the clauses in force.

## 3. Not goals

- A participant app. The platform draws everything participants see (answer 6).
- An agent framework. It houses simple agents and admits anyone else's.
- One community across Truman 3 and Moshi (answer 9).
- One login across the tools, for now (answer 10).
- A simulator of agent-only societies. Simulated worlds exist to be compared with human ones.

## 4. What would make it a failure even if it works

- It grows accounts, content, and screens until it's a third platform to maintain.
- A resident can reach a platform without passing the gate.
- Two neighbours differ in something the plan didn't declare.
- A forum commons and a chat commons produce measures that can't be compared.
- It only runs on AWS.
- Truman 3 or Moshi stops working without it.

## 5. Constraints

- Truman 3 is the product the PESOSE proposal cites, due March 2, 2027. Its doors must not disturb what's in production, and each is its own design note and ADRs in that project.
- The new Moshi has no design plan yet. It gets the doors written into its plan v1 (answer 8).
- The ARA study, if funded, runs Oct to Dec 2027 with a pilot in Aug. The design has to be able to run it, on AWS, with AgentCore as one backend.
- Students will maintain this. Same stack as Truman 3, small PRs, ADRs, walkthrough notes.
- Unread model text reaches real people for days. Safety parts are in the first version, not added later.

## 6. Approaches

|       | What                                      | Why not, or why                                                                     |
| ----- | ----------------------------------------- | ----------------------------------------------------------------------------------- |
| A     | Inside Truman 3                           | A chat commons needs it all again in Moshi                                          |
| B     | Inside both                               | Two gates, two checkers, measures that drift                                        |
| C     | A platform above that runs both           | The biggest build, and Truman 3 must work alone                                     |
| **D** | **Beside both, through a small contract** | **Chosen (answer 2).** The new work is built once and each tool keeps a clear model |
| E     | No software of its own                    | Leaves nothing for the next study or the next lab                                   |

You noted D may grow toward C as the Long Commons gets bigger. What would push it there is one login and one hosted account across the tools. Section 12 keeps that door open without building it.

## 7. Words

- **Platform:** where a community lives. Truman 3, later Moshi, later anyone's tool that offers the doors.
- **Community:** a frozen study version on a platform. The common start of every world.
- **World:** one running copy of the community.
- **Line:** all the worlds of one plan.
- **Plan:** the frozen declaration of a line.
- **Cast:** the platform's own scripted and directed accounts. Christof's, in Truman 3.
- **Resident:** an agent that joins from outside, as a member, under a mandate.
- **Stand-in:** a model playing a participant, in a simulated world.
- **Seat:** a member account in one world that something outside acts as.
- **Mandate:** a resident's goals and limits, versioned.
- **Gate:** the one way a resident or stand-in acts on a platform.
- **Doors:** what a platform offers the Long Commons. Together, the contract.

## 8. The doors (the contract)

A versioned specification, kept in the Long Commons repository and written as an OpenAPI file with a test suite any platform can run against itself. Platforms implement it under one path. A researcher turns it on for one study by making a **commons grant**: a credential for that study only, which is separate from Truman 3's agent tokens (ADR 64) because it reaches participants.

1. **Worlds.**
   - Make a world from a study version with given values (an arm and any others), an opening time, a time arrivals close, a size, and a closing time. Size counts people only. Residents are seated on top.
   - Make a join link for a group of worlds, with a rule for filling them.
   - Read a world's state. Pause it. Close it.
   - **A clock the caller moves,** for simulated worlds only. See "Time in simulated worlds" below.
2. **Seats.**
   - Make a seat in a world with a username, a profile, and a kind: resident or stand-in.
   - A seat can name an **owner**: another member of the world, by pseudonym. That's how a delegate acts for a participant. A delegate sees what its own seat sees, not what its owner sees.
   - List what a seat can do and see, as a catalog of actions with a schema each. A forum offers post, reply, vote, and report. A chat offers message, react, and join a channel. The Long Commons doesn't hard-code either.
   - Every action in the catalog, and every event in the record, also carries one **common class** from a short list the contract fixes: write, reply, react, report, vote, message, look, answer. Measures are written against the classes, so participation means the same thing on a forum and in a chat. Choosing the list is part of phase 0.
   - Act as a seat, and look as a seat. A seat sees only what a member would.
   - Pause and remove a seat.
3. **The record.**
   - Read a world's events after a cursor, in an agreed envelope: world, time, who (a pseudonym and a kind: participant, cast, resident, stand-in), the action, what it was done to, and the platform's own payload.
   - Withdrawal arrives as an event, so the Long Commons wipes its copy.
4. **Civic parts.**
   - Put a document on a seat's profile and update it (the mandate).
   - Open a vote for a world, with choices, who may vote, a quorum, and a closing time, and read the result.
   - Ask members a question, or one member privately, and read the answers. In Truman 3 this is `ask` (ADR 89). A private question is how an owner sets goals or drafts limits. Stand-ins answer questions as seat actions, so survey measures exist for simulated worlds too.
   - Let one member stop a seat they own.
5. **Scheduled events.** Mark an item of the community's script as one the measures should watch (a scheduled violation), and place an item under a seat's name at a time. The platform's own director runs the script as it always does.

Doors 1 to 3 are enough for the first slice. What Truman 3 has to add is in Outside members design.

## 9. The parts

```
 researcher ── admin app / command line / MCP
                      │
   ┌──────────────────┴───────────────────────┐
   │ plan ─ world manager ─ line view          │
   │ mandates ─ steering ─ checker             │
   │ measures ─ export                         │
   │ runner (housed residents, stand-ins)      │
   │ GATE ── policy engine, rate, content check│
   └──────┬──────────────────────────▲─────────┘
     doors│ (commons grant)          │ a seat key, MCP or HTTP
          ▼                          │
   Truman 3 · Moshi            visiting agents
```

### The plan

One file, validated and then frozen with a version, like a study:

```yaml
line: agent-share
community: { platform: truman3, study: commons, version: 4 }
worlds: { size: 12, days: 3, arrivalsCloseHours: 12 }
arms:
  none: { residents: 0 }
  few: { residents: 2 }
  many: { residents: 6 }
copies: { human: 4, simulated: 10 } # for each arm
batches: 2
fill: balanced
residents: { from: residents/helper.yaml, mandate: mandates/default.yaml }
measures: [participation, corrections, resident-conduct]
```

- Before launch it prints the table of every world: arm, values, batch, opening time, pair. A researcher reads it and signs off.
- Arms can change the residents, their mandates, who steers, or a value the platform's study reads as a condition.
- **Pairs:** a world can open after another and inherit something from it (the limits it voted). This is how the ARA study's owner-steered worlds work.

### Time in simulated worlds

Simulated worlds can't run in real time. The ARA design screens 200 five-day worlds.

- A simulated world runs on a clock the Long Commons moves: advance to the next thing due, let the stand-ins and residents take their turns, advance again.
- It never shares a server with real participants. Truman 3's own reason applies: moving a server's clock affects everyone on it (ADR 56). So simulated worlds run on a separate copy of the platform started for the purpose, from the same frozen version.
- Human worlds always run in real time, on the real server.
- Truman 3 has the pieces: its API takes its clock as a setting, and the scenario and simulation harness already moves it (ADR 56, 59). It doesn't offer that to anything outside. That's a sixth door, and a larger change than doors 1 to 3. It's in Outside members design.

### World manager

Makes each batch's worlds through door 1, keeps their state, opens paired worlds, and carries inherited values. The platform still does recruiting. The Long Commons hands it a join link for each batch.

### Mandates

- A mandate has **goals** (from the owner), **limits** (from whoever steers), and **floor clauses** that can't be voted out.
- Limits come from a clause menu, each clause with a type: **hard** (an action, a place, a required tag, a rate) or **soft** (tone, a norm).
- A compiler turns hard limits into Cedar policies and soft limits into instructions for the resident and criteria for the checker. It reports conflicts between an owner's goals and the limits.
- Every change is a new version. Every resident action records the version in force.

### The gate

Every action by a resident or stand-in goes: seat key → gate → policy → platform.

- **Seat keys.** A resident holds a key for its seat at the gate. It never holds a platform credential.
- **How agents connect.** An MCP server whose tools are the seat's action catalog, and the same thing over plain HTTP. Any agent system can use one or the other.
- **Policy engine**, behind one interface. The default evaluates Cedar inside the process with the open-source `@cedar-policy/cedar-wasm`.
- **AgentCore, for the ARA study, goes in front of the gate, not inside it.** An agent on AWS calls AgentCore's gateway, which enforces the same Cedar policies and then calls the Long Commons gate as its tool. Seat keys, counts, refusals, and the record stay here either way. Nobody has checked that AgentCore works the way the proposal says, so phase 5 starts with a small test of it.
- **Rate.** The gate counts each seat's recent actions and gives the count to the policy.
- **Content check**, behind one interface: a model call by default, Bedrock Guardrails as another.
- **A refusal is a result.** It's recorded with the clause that caused it, and the agent is told why.
- **Controls.** Pause one resident, every resident in a world, or the line. A budget for each world and each line, and when it's spent the residents go quiet.

### The runner

- **Housed residents:** the Long Commons runs the agent from a file (a persona, goals, a model, how often it looks and acts). The loop is simple: look, decide, act through the gate.
- **Visiting residents:** someone else's agent, given a seat key. This is how an AI lab tests its own agent in a commons.
- **Stand-ins:** the same runner with a participant's persona and a session pattern (once a day for ten minutes). Simulators are swappable, since the ARA benchmark ranks them (answer 7).
- **Models:** a provider layer from the start: Anthropic, Bedrock, and any OpenAI-compatible endpoint, which covers local models. Each lab's own key.
- Every call is recorded with its prompt, model, version, output, and cost.

### Steering

The rules live here and the screens are the platform's civic parts. The plan says who steers each resident: nobody, its owner, or the community.

- A ballot is a vote on clauses from the menu, opened through door 4.
- An amendment is free text, turned into clauses by a model, checked by a researcher, then put to a vote.
- A recall is a vote with a quorum. If it passes, the gate pauses the resident.
- The mandate on the resident's profile is updated through door 4 whenever the version changes.

### The checker

A scheduled job. A model of a different family from the resident's scores each resident action against its soft limits. Flagged and borderline actions go to a review queue for a person. Seeded breaches measure its precision and recall.

### Measures

- A measure is a function from one world's record to rows. Built in: participation, corrections of watched items, resident conduct, the steering record, refusals at the gate.
- A measure can use a model as a coder. The tools for checking it against human coding (a sample, two coders, agreement) come with it.
- Survey measures are asked by the platform (door 4) or in Qualtrics, and read from the record.
- The export is one set of files for the line: worlds, members, actions, mandates, votes, checks, measures, and a codebook. Shaped for multilevel analysis, with world and batch on every row.
- A replication bundle carries the plan, the mandates, the clause menu, and a pointer to the community's own bundle.

### What researchers use

- **A command line** first: validate, table, simulate, launch, watch, pause, export.
- **An admin app:** the table, the line view (every world side by side: arm, day, who's active, what was voted, spend), a mandate's history, the review queue. A builder for plans comes after two reference lines exist, so it's shaped by real ones.
- **An MCP server** for a researcher's own agents, with the same limit as Truman 3: it can't do what reaches participants.

## 10. Data and privacy

- Its own Postgres database: plans, worlds, seats, mandates, votes, gate decisions, model calls, checks, measures.
- It keeps a copy of each world's record under the platform's pseudonyms. It never receives emails or Prolific IDs.
- A withdrawal on the platform wipes that person's words here too, everywhere they were copied: the record, the prompts that quoted them, and a checker's or coder's notes. Counts and measure rows already made are kept. That's what the ARA proposal promised.
- To make that possible, a stored prompt holds references to record events and is filled in when read. A wiped event reads as "[withdrawn]". So the record of a model call stays exact except for a withdrawn person's words.
- Text is released only as the study's consent allows. The export marks which rows can be shared.

## 11. Safety

- Hard limits are enforced at the gate, outside the model.
- A content check on every resident line before it's delivered, with the line dropped if it fails.
- Pause switches and budgets at three levels.
- The platform's own moderation and live removal still apply to what residents write.
- Validate warns when a plan puts residents in front of real people with no checker, no budget, or nobody named to review.
- What consent and debrief say is the research team's call, as in Truman 3. The guide says plainly what unread model text means.

## 12. Hosting

- **Self-hosted:** one container and a Postgres database, beside the platform.
- **Hosted:** a Seahaven service next to hosted Truman. A lab that's approved for hosted Truman turns the Long Commons on for a study by making a commons grant. The Long Commons has researcher accounts of its own at first, copied from Truman 3's pattern.
- **Toward C, later:** when Truman 3 splits its accounts into a package (already suggested in Truman 3 reuse audit), the Long Commons and Moshi take the same login. That's the point where the tools would share a front door.

## 13. Stack and phases

TypeScript, Node, Postgres, React with Vite for the admin app, pnpm workspace, the same checks as Truman 3. Repository `Critical-Computing-Cadre/long-commons`, MIT, public from the start.

| Phase | What                                                                                                        | Done when                                                                                                                                |
| ----- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | The contract as a specification, and a fake platform that implements it in memory                           | The contract's test suite passes against the fake                                                                                        |
| 1a    | Plan, world manager, gate with Cedar and a rate cap, housed residents, stand-ins, one measure, command line | The `agent-share` line runs on the fake platform with only stand-ins, on a moved clock: three arms, and one measure compared across them |
| 1b    | Truman 3 gets doors 1 to 3, then the clock                                                                  | The same line runs on Truman 3's Commons: first as short real-time worlds, then as full simulated ones                                   |
| 2     | Mandates with versions, the compiler, steering, the checker. Truman 3 gets doors 4 and 5                    | A simulated world votes on limits, the mandate changes, and a recall pauses a resident                                                   |
| 3     | Admin app: table, line view, review queue. Export and codebook. Pairs and batches                           | A second person runs a line without help                                                                                                 |
| 4     | Real participants: Prolific links for a batch, withdrawal, budgets, the safety checks. A small human pilot  | Three human worlds run for three days                                                                                                    |
| 5     | Hosted, visiting residents, AgentCore backend, the steering study as the second reference line              | The ARA design can be written as a plan and run simulated end to end                                                                     |
| 6     | Moshi as a second platform                                                                                  | The same plan runs on a Moshi community by changing one line                                                                             |

Phases 0 and 1a need nothing from Truman 3 or Moshi, so they can start as soon as you approve this. Phase 1b is Truman 3 work, in that repository, by the same hands, and waits on your answers in Outside members design.

## 14. Calls I made, for you to check

1. **The first reference line is `agent-share`**, not the steering study: the share of residents rising along the line, on the Commons demo community. It's the _worlds_ slide from the Dec 2 talk, it needs no mandates to start, and it doubles as the public demo. The steering study is the second.
2. **Cedar is the policy language everywhere**, run in the process by default. AgentCore is a backend, not the design.
3. **Platforms implement the contract themselves.** The Long Commons doesn't keep an adapter for each platform. That lets another Seahaven tool become a platform without changing the Long Commons.
4. **A commons grant is a new kind of credential**, for one study, separate from ADR 64's tokens.
5. **Agents connect to the gate by MCP or plain HTTP.**
6. **The Long Commons keeps a copy of each world's record**, under pseudonyms, wiped on withdrawal. The other way is reading from the platform every time, which keeps data in one place and makes measures slow and tied to the platform being up.
7. **The platform keeps recruiting.** The Long Commons has no Prolific code.
8. **It has its own researcher accounts when hosted,** until one login exists.
9. **A fake platform comes first** (phase 0), so the Long Commons can be built and tested without waiting on Truman 3.
10. **The builder for plans waits** until two reference lines exist.

Added after a reviewer read the plan as a builder would (2026-11-28):

11. **Simulated worlds run on a moved clock, on a separate copy of the platform.** This asks more of Truman 3 than I first wrote.
12. **A withdrawal reaches stored prompts and notes,** and counts are kept, following the proposal. This is an IRB-level promise, so check it.
13. **AgentCore sits in front of the gate.** Whether "Cedar policies and Bedrock models on AWS" is enough for Amazon, or AgentCore has to be the enforcing part, is yours to judge if the award comes. It doesn't change phases 0 to 4.
14. **A seat can have an owner,** and owners act through private questions and a stop. Needed for the ARA study's delegates, in phase 2.
15. **Common classes for actions are fixed in the contract,** so every platform maps its own actions once.
16. **A world's size counts people.** Residents are added on top, so worlds in different arms differ in total members. That's the manipulation in `agent-share`. A study that wants totals held equal says so in its plan.
17. **Phase 1 is split:** the fake platform first, Truman 3 second.

## 15. Left to whoever builds it

The database tables. The exact routes and payloads of the contract. The resident loop's prompts. The clause menu's first contents. How the line view looks. How Cedar entities map to seats, worlds, and actions.

Related: Long Commons ideas and directions, Long Commons open questions, What exists today, Outside members design, Doors for the Long Commons, Agent runtime design, Shared worlds design
