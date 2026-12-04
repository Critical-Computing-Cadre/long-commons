import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api, type LineRow, type Measure } from "../api.ts";
import { CsvTable } from "../components/CsvTable.tsx";
import { EVERY_MS, LiveSection, useLive } from "../components/Live.tsx";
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
      <LiveSection run={run} />
      {rows.isPending && <Notice>Reading the run...</Notice>}
      {rows.isError && <Notice>The run couldn't be read: {rows.error.message}</Notice>}
      {rows.data && <LineTable run={run} rows={rows.data} />}
      {measures.data && <RunMeasures run={run} measures={measures.data} />}
    </>
  );
}
