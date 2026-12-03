import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, type RunSummary } from "../api.ts";
import { type Session, useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";

/** Every run under the root. */
export function RunsTable({ runs }: { runs: RunSummary[] }) {
  if (runs.length === 0) {
    return (
      <Notice>
        There are no runs here yet. Run a line with <code>commons simulate</code> into a folder
        under this one, then reload.
      </Notice>
    );
  }
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-slate-300 text-left text-slate-600">
          <th className="py-2">Run</th>
          <th>Line</th>
          <th>Plan version</th>
          <th>Worlds</th>
          <th>Kinds</th>
          <th>Read by a model</th>
          <th>Waiting for review</th>
        </tr>
      </thead>
      <tbody>
        {runs.map((run) =>
          run.unreadable ? (
            <tr key={run.name} className="border-b border-slate-200">
              <td colSpan={7} className="py-2 text-slate-600">
                {run.name}: this run's folder couldn't be read. It may still be being written.
              </td>
            </tr>
          ) : (
            <tr key={run.name} className="border-b border-slate-200">
              <td className="py-2">
                <Link to="/runs/$run" params={{ run: run.name }} className="text-primary underline">
                  {run.name}
                </Link>
              </td>
              <td>{run.line}</td>
              <td className="font-mono text-xs">{run.planVersion}</td>
              <td>{run.worlds}</td>
              <td>{run.modes.join(", ")}</td>
              <td>
                {[run.coded ? "coded" : "", run.checked ? "checked" : ""]
                  .filter(Boolean)
                  .join(", ") || "no"}
              </td>
              <td>
                {run.checked ? (
                  <Link
                    to="/runs/$run/review"
                    params={{ run: run.name }}
                    className="text-primary underline"
                  >
                    {run.pendingReview}
                  </Link>
                ) : (
                  "-"
                )}
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

/** Where the runs page's runs are. */
export function runsAbout({ me, lab }: Session): string {
  if (me.mode === "signed-in") {
    const here = me.labs.find((each) => each.slug === lab);
    return `${here?.name ?? lab ?? "This lab"}'s runs.`;
  }
  return "Every run folder under the folder this app was opened on.";
}

export function RunsPage() {
  const session = useSession();
  const runs = useQuery({ queryKey: ["runs"], queryFn: api.runs });
  return (
    <>
      <Title about={runsAbout(session)}>Runs</Title>
      {runs.isPending && <Notice>Reading the runs...</Notice>}
      {runs.isError && <Notice>The runs couldn't be read: {runs.error.message}</Notice>}
      {runs.data && <RunsTable runs={runs.data} />}
    </>
  );
}
