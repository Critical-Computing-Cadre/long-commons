import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, type LineRow, type MandateVersion } from "../api.ts";
import { Notice, Title } from "../components/Shell.tsx";

/** Every version of one resident's mandate, and what each changed. */
export function MandateHistory({
  resident,
  versions,
}: {
  resident: string;
  versions: MandateVersion[];
}) {
  return (
    <section
      className="rounded border border-slate-200 bg-white p-4"
      aria-label={`${resident}'s mandate`}
    >
      <h3 className="mb-2 font-medium">{resident}</h3>
      {versions.length === 0 ? (
        <p className="text-sm text-slate-600">
          No mandate: this line gives its residents a fixed one, or none.
        </p>
      ) : (
        <ol className="flex flex-col gap-1 text-sm">
          {versions.map((version) => (
            <li key={version.version}>
              <span className="font-mono">v{version.version}</span> {version.cause},{" "}
              {version.at.slice(0, 16).replace("T", " ")}
              {Object.keys(version.changed).length > 0 && (
                <span className="text-slate-600">
                  {": "}
                  {Object.entries(version.changed)
                    .map(([clause, [from, to]]) => `${clause} ${from} → ${to}`)
                    .join("; ")}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** One world's days, as numbers. */
export function WorldDays({ row }: { row: LineRow }) {
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-slate-300 text-left text-slate-600">
          <th className="py-2">Day</th>
          <th>People</th>
          <th>Stand-ins</th>
          <th>Residents</th>
          <th>Posts and replies</th>
          <th>Refused</th>
        </tr>
      </thead>
      <tbody>
        {row.days.map((day) => (
          <tr key={day.day} className="border-b border-slate-200">
            <td className="py-1">{day.day}</td>
            <td>{day.people}</td>
            <td>{day.standIns}</td>
            <td>{day.residents}</td>
            <td>{day.writes}</td>
            <td>{day.refusals}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Mandates({ run, world, resident }: { run: string; world: string; resident: string }) {
  const versions = useQuery({
    queryKey: ["mandates", run, world, resident],
    queryFn: () => api.mandates(run, world, resident),
  });
  return versions.data ? <MandateHistory resident={resident} versions={versions.data} /> : null;
}

export function WorldPage({ run, world }: { run: string; world: string }) {
  const rows = useQuery({ queryKey: ["line", run], queryFn: () => api.line(run) });
  const row = rows.data?.find((each) => each.worldId === world);
  return (
    <>
      <Title
        about={
          <Link to="/runs/$run" params={{ run }} className="text-primary underline">
            Back to the line
          </Link>
        }
      >
        {row ? `${row.worldKey}` : world}
      </Title>
      {rows.isPending && <Notice>Reading the run...</Notice>}
      {rows.data && !row && <Notice>This run has no world {world}.</Notice>}
      {row && (
        <div className="flex flex-col gap-6">
          <WorldDays row={row} />
          <h2 className="text-lg font-medium">Residents' mandates</h2>
          {row.residents.length === 0 && <Notice>This world has no residents.</Notice>}
          <div className="grid gap-4 md:grid-cols-2">
            {row.residents.map((resident) => (
              <Mandates key={resident} run={run} world={world} resident={resident} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}
