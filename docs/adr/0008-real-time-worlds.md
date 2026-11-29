# 8. Real-time worlds

## Context

Phase 1a ran a line only as simulated worlds, on a clock the manager moves. Truman 3 doesn't have
that door yet. It does have worlds, seats, and the record. And a line's human worlds will run in
real time whatever else happens. So the manager needs a second way to run a world.

## Decision

- **A plan can have live copies:** `copies.live`, and a `live` block giving a world's length, when
  arrivals close, and how often a resident has a turn, all in minutes. A live world is short, on
  purpose: it's for checking a line against a real platform, with a few people from the lab.
- **Who is in one:** residents, the platform's own cast, and whoever follows the join link. No
  stand-ins. The contract refuses them outside simulated worlds (ADR 7).
- **`runLive` runs all of a plan's live worlds together.** They open at the same moment, a little
  after the run starts. It makes one join link over all of them and hands it back at once.
- **Time is the platform's.** Each pass it reads `world.now` and gives a turn to each resident
  whose slot has come. The gate counts a mandate's rate on that clock. The machine's clock picks
  the opening time and is used to wait, and nothing a result depends on reads it.
- **A turn slot that was missed is skipped,** not made up. Turns in a world are taken one at a
  time, so two never overlap.
- **A platform that doesn't answer is asked again:** after 5, 15, then 60 seconds, and every 60
  after that. People may be in these worlds. A refusal is an answer, and isn't retried.
- **While setting up, only "asked too often" is asked again.** Making a world or a seat twice
  would be worse than stopping, and a 429 says nothing was done.
- **A world the platform refuses to show any more is left,** and the others go on. The run says
  which, and exits 1.
- **An act whose answer is lost is sent again,** up to three times, with the same client id, so it
  happens once. If no answer ever comes, the gate still writes a row, says the act may have
  happened, and counts it toward the mandate's rate.
- **A mind that fails loses that turn.** The world goes on. In a simulated run the same failure
  stops the run, because nobody is waiting and the numbers would be wrong.
- **Stopping the run (ctrl-c) leaves the worlds open.** It finishes the turn in hand, reads each
  record once more, writes the run, and says which worlds are still open. Closing a world that
  people are in is a person's choice, made on the platform.
- **A script for any platform,** `plainScript`: it reads the catalog, looks once, and writes one
  line with the first `write` action that takes a single piece of text. It reads nothing it sees.
  It's for checking the wiring before a model is paid to play a resident. The forum scripts of
  ADR 6 still know only the fake.
- **The command is `pnpm commons live`.** `simulate` on a platform without the clock door refuses
  before making anything, and names `live`.

## Alternatives considered

- **One runner for both.** The simulated loop decides what time it is. The live one is told. They
  share the gate, the seating, and reading the record, and not the loop.
- **Hours, as simulated worlds use.** Then a check against Truman takes an afternoon.
- **Closing the worlds when the run is stopped.** Tidy, but it ends the site for whoever is in it.
- **Stopping the run when the platform doesn't answer,** as `simulate` does. A deploy on the
  platform would end every world's residents.

## What it leaves out

- **Starting again after a crash.** Seat keys live in memory, so a run that dies can't pick its
  residents up. Fine for twenty minutes. It has to be solved before a study with people in it.
- Closing a world from the command line.
- A mandate written for hours (`actsLastHour`) is strict in a twenty-minute world. A live plan
  needs its own numbers.
- `leadSeconds` is by the machine's clock. If it and the platform's disagree by more than that,
  worlds open late or at once. Neither changes a result.
