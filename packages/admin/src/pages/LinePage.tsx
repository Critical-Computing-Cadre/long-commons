import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api, type LaunchView, type LineRow, type Measure } from "../api.ts";
import { CsvTable } from "../components/CsvTable.tsx";
import { EVERY_MS, LiveSection, useLive } from "../components/Live.tsx";
import { canLaunch, canRunJobs, useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";
import { saveFile, zipFiles } from "../zip.ts";

/** One cell a day, darker for more writing, with the numbers on hover and for screen readers. */
function Days({ row, most }: { row: LineRow; most: number }) {
  return (
    <div className="flex gap-0.5">
      {row.days.map((day) => {
        const share = most === 0 ? 0 : day.writes / most;
        const shade =
          share === 0
            ? "bg-slate-100"
            : share < 0.34
              ? "bg-sky-200"
              : share < 0.67
                ? "bg-sky-400"
                : "bg-sky-700";
        const said = `Day ${day.day}: ${day.writes} posts and replies; ${day.people} people, ${day.standIns} stand-ins and ${day.residents} residents active; ${day.refusals} refused`;
        return (
          <span
            key={day.day}
            role="img"
            title={said}
            aria-label={said}
            className={`inline-block h-5 w-5 rounded-sm ${shade}`}
          />
        );
      })}
    </div>
  );
}

const count = (items: { [key: string]: string }[], key: string) => {
  const found = new Map<string, number>();
  for (const item of items) found.set(item[key] ?? "", (found.get(item[key] ?? "") ?? 0) + 1);
  return [...found].map(([name, n]) => `${name} ${n}`).join(", ");
};

/** Every world side by side, grouped by arm. */
export function LineTable({ run, rows }: { run: string; rows: LineRow[] }) {
  if (rows.length === 0) return <Notice>This run has no worlds.</Notice>;
  const most = Math.max(0, ...rows.flatMap((row) => row.days.map((day) => day.writes)));
  const arms = [...new Set(rows.map((row) => row.arm))];
  return (
    <div className="flex flex-col gap-8">
      {arms.map((arm) => (
        <section key={arm} aria-labelledby={`arm-${arm}`}>
          <h2 id={`arm-${arm}`} className="mb-2 text-lg font-medium">
            {arm}
          </h2>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-300 text-left text-slate-600">
                <th className="py-2">World</th>
                <th>Days</th>
                <th>Votes</th>
                <th>Proposals</th>
                <th>Residents stopped</th>
                <th>Model tokens</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((row) => row.arm === arm)
                .map((row) => (
                  <tr key={row.worldId} className="border-b border-slate-200 align-top">
                    <td className="py-2">
                      <Link
                        to="/runs/$run/worlds/$world"
                        params={{ run, world: row.worldId }}
                        className="text-primary underline"
                      >
                        {row.worldKey}
                      </Link>
                      <div className="text-xs text-slate-500">{row.mode}</div>
                    </td>
                    <td>
                      <Days row={row} most={most} />
                    </td>
                    <td>
                      {count(
                        row.votes.map((vote) => ({ kind: `${vote.kind}: ${vote.decided}` })),
                        "kind",
                      ) || "-"}
                    </td>
                    <td>{count(row.amendments, "status") || "-"}</td>
                    <td>{row.residentsPaused}</td>
                    <td>
                      {row.tokens.length === 0
                        ? "-"
                        : row.tokens
                            .map((each) => `${each.by} ${each.input + each.output}`)
                            .join(", ")}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

/** A run's measures, each `measures/*.csv` as a table, and the run as a download. */
export function RunMeasures({ run, measures }: { run: string; measures: Measure[] }) {
  const [problem, setProblem] = useState<string | null>(null);
  const download = async () => {
    setProblem(null);
    try {
      saveFile(`${run}.zip`, zipFiles(await api.exportRun(run)), "application/zip");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <section className="mt-8 flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <h2 className="text-lg font-medium">Measures</h2>
        <button
          type="button"
          className="rounded border border-slate-300 bg-white px-3 py-1 text-sm"
          onClick={() => void download()}
        >
          Download the run (a zip of its run folder)
        </button>
        {problem && <span className="text-sm text-red-800">{problem}</span>}
      </div>
      {measures.length === 0 && <Notice>This run has no measures yet.</Notice>}
      {measures.map((measure) => (
        <div key={measure.name}>
          <h3 className="mb-1 font-medium">{measure.name}</h3>
          <CsvTable csv={measure.csv} />
        </div>
      ))}
    </section>
  );
}

/** What a person asks of a launched run from its page. */
export type LaunchAsk =
  | { kind: "stop"; why: string }
  | { kind: "end"; name: string; why: string }
  | { kind: "answer"; made: string }
  | { kind: "answer"; madeNothing: true }
  | { kind: "answer"; carryOn: true };

/** Whether what was typed is the run's name, exactly: the check before End. */
export const endNameMatches = (typed: string, run: string) => typed !== "" && typed === run;

const STATE: Record<LaunchView["state"], string> = {
  waiting: "Waiting for a runs worker to take it.",
  running: "Running.",
  stopped: "Stopped.",
  done: "Finished.",
  failed: "Failed.",
};

const button = "rounded border border-slate-300 bg-white px-3 py-1 text-sm disabled:opacity-50";

function AnswerQuestion({ busy, onAsk }: { busy: boolean; onAsk: (ask: LaunchAsk) => void }) {
  const [made, setMade] = useState("");
  return (
    <div className="mt-3 flex flex-col gap-3">
      <div>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => onAsk({ kind: "answer", madeNothing: true })}
        >
          Nothing was made
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm">
          Id of what was made
          <input
            className="ml-2 rounded border border-slate-300 p-1"
            value={made}
            onChange={(event) => setMade(event.target.value.trim())}
          />
        </label>
        <button
          type="button"
          className={button}
          disabled={busy || made === ""}
          onClick={() => onAsk({ kind: "answer", made })}
        >
          It was made
        </button>
      </div>
    </div>
  );
}

function StopForm({ busy, onAsk }: { busy: boolean; onAsk: (ask: LaunchAsk) => void }) {
  const [why, setWhy] = useState("");
  return (
    <form
      className="mt-3 flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onAsk({ kind: "stop", why: why.trim() });
      }}
    >
      <label className="text-sm">
        Why you're stopping it
        <input
          className="ml-2 rounded border border-slate-300 p-1"
          value={why}
          maxLength={500}
          onChange={(event) => setWhy(event.target.value)}
        />
      </label>
      <button type="submit" className={button} disabled={busy}>
        Stop
      </button>
      <p className="w-full text-xs text-slate-600">
        No new batch opens and residents go quiet. Worlds already open stay open, and the people in
        them carry on without residents. Carry on resumes the run.
      </p>
    </form>
  );
}

function EndForm({
  run,
  busy,
  onAsk,
}: {
  run: string;
  busy: boolean;
  onAsk: (ask: LaunchAsk) => void;
}) {
  const [name, setName] = useState("");
  const [why, setWhy] = useState("");
  return (
    <form
      aria-label="End the run"
      className="mt-4 rounded border border-red-200 bg-red-50 p-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (endNameMatches(name, run)) onAsk({ kind: "end", name, why: why.trim() });
      }}
    >
      <p className="mb-2">
        Ending closes every world the run opened, and marks the run finished. It can't be undone.
        People in open worlds lose them. Closing worlds with people in them may be the research
        team's and the IRB's decision.
      </p>
      <label className="mb-2 block">
        Why you're ending it
        <input
          className="mt-1 block w-full rounded border border-slate-300 p-1"
          value={why}
          maxLength={500}
          onChange={(event) => setWhy(event.target.value)}
        />
      </label>
      <label className="mb-2 block">
        Type the run's name, {run}, to end it.
        <input
          className="mt-1 block w-full rounded border border-slate-300 p-1"
          value={name}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <button
        type="submit"
        className="rounded bg-red-700 px-3 py-1 text-white disabled:opacity-50"
        disabled={busy || !endNameMatches(name, run)}
      >
        End
      </button>
    </form>
  );
}

/**
 * A launched run's job: its state, the question it needs answered or why it stopped, and what a
 * person may do. Without `mayAct` it only says; End is for `mayEnd` (owners).
 */
export function LaunchPanel({
  run,
  launch,
  mayAct,
  mayEnd,
  busy = false,
  error = null,
  onAsk,
}: {
  run: string;
  launch: LaunchView;
  mayAct: boolean;
  mayEnd: boolean;
  busy?: boolean;
  error?: string | null;
  onAsk: (ask: LaunchAsk) => void;
}) {
  const open =
    launch.state === "running" || launch.state === "stopped" || launch.state === "waiting";
  return (
    <section aria-labelledby="launch" className="mb-8 rounded border border-slate-300 p-4">
      <h2 id="launch" className="text-lg font-medium">
        This launched run
      </h2>
      <p role="status" className="text-sm text-slate-700">
        {STATE[launch.state]}
      </p>
      {launch.note && <p className="mt-1 text-sm text-amber-800">{launch.note}</p>}
      {launch.state === "stopped" && launch.question && (
        <p className="mt-2 text-sm font-medium">{launch.question}</p>
      )}
      {launch.state === "stopped" && launch.reason && (
        <p className={launch.question ? "mt-1 text-sm text-red-800" : "mt-2 text-sm font-medium"}>
          {launch.reason}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {error}
        </p>
      )}
      {mayAct && launch.state === "stopped" && launch.question && (
        <AnswerQuestion busy={busy} onAsk={onAsk} />
      )}
      {mayAct && launch.state === "stopped" && !launch.question && (
        <div className="mt-3">
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => onAsk({ kind: "answer", carryOn: true })}
          >
            Carry on
          </button>
        </div>
      )}
      {mayAct && launch.state === "running" && <StopForm busy={busy} onAsk={onAsk} />}
      {mayEnd && open && <EndForm run={run} busy={busy} onAsk={onAsk} />}
    </section>
  );
}

/** The launch part of a run's page: nothing for a run the app didn't launch. */
function LaunchSection({ run, launch }: { run: string; launch: LaunchView }) {
  const session = useSession();
  const client = useQueryClient();
  const act = useMutation({
    mutationFn: (ask: LaunchAsk) => {
      if (ask.kind === "stop") return api.stopJob(launch.job, { why: ask.why });
      if (ask.kind === "end") return api.endJob(launch.job, { name: ask.name, why: ask.why });
      const { kind: _, ...answer } = ask;
      return api.answerJob(launch.job, answer);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["live", run] }),
  });
  return (
    <LaunchPanel
      run={run}
      launch={launch}
      mayAct={canRunJobs(session)}
      mayEnd={canLaunch(session)}
      busy={act.isPending}
      error={act.error ? act.error.message : null}
      onAsk={(ask) => {
        act.reset();
        act.mutate(ask);
      }}
    />
  );
}

export function LinePage({ run }: { run: string }) {
  const live = useLive(run);
  // While a run is going, its line is read again with it.
  const going = !live.data?.finished && !(live.isError && live.data === undefined);
  const rows = useQuery({
    queryKey: ["line", run],
    queryFn: () => api.line(run),
    refetchInterval: going ? EVERY_MS : false,
  });
  const measures = useQuery({ queryKey: ["measures", run], queryFn: () => api.measures(run) });
  return (
    <>
      <Title
        about={
          <>
            Every world side by side. Each square is a day, darker for more writing. Hover for the
            numbers.{" "}
            <Link to="/runs/$run/review" params={{ run }} className="text-primary underline">
              The review queue
            </Link>
          </>
        }
      >
        {run}
      </Title>
      {live.data?.launch && <LaunchSection run={run} launch={live.data.launch} />}
      <LiveSection run={run} />
      {rows.isPending && <Notice>Reading the run...</Notice>}
      {rows.isError && <Notice>The run couldn't be read: {rows.error.message}</Notice>}
      {rows.data && <LineTable run={run} rows={rows.data} />}
      {measures.data && <RunMeasures run={run} measures={measures.data} />}
    </>
  );
}
