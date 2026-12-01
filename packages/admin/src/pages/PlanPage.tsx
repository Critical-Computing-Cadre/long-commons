import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, type PlanAnswer } from "../api.ts";
import { Notice, Title } from "../components/Shell.tsx";

/** A plan's problems, warnings, and worlds. */
export function PlanReport({ answer }: { answer: PlanAnswer }) {
  return (
    <div className="flex flex-col gap-4">
      {answer.problems.length > 0 && (
        <section
          aria-label="Problems"
          className="rounded border border-red-200 bg-red-50 p-4 text-sm"
        >
          <h2 className="mb-1 font-medium text-red-900">What's wrong with it</h2>
          <ul className="list-disc pl-5">
            {answer.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </section>
      )}
      {answer.warnings.length > 0 && (
        <section
          aria-label="Warnings"
          className="rounded border border-amber-200 bg-amber-50 p-4 text-sm"
        >
          <h2 className="mb-1 font-medium text-amber-900">Worth knowing</h2>
          <ul className="list-disc pl-5">
            {answer.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      )}
      {answer.version && (
        <>
          <p className="text-sm text-slate-600">
            Version <span className="font-mono">{answer.version}</span>, {answer.rows.length}{" "}
            worlds.
          </p>
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-300 text-left text-slate-600">
                <th className="py-2">World</th>
                <th>Arm</th>
                <th>Kind</th>
                <th>Stand-ins</th>
                <th>Residents</th>
                <th>Values</th>
                <th>Opens</th>
                <th>Closes</th>
              </tr>
            </thead>
            <tbody>
              {answer.rows.map((row) => (
                <tr key={row.key} className="border-b border-slate-200">
                  <td className="py-1">{row.key}</td>
                  <td>{row.arm}</td>
                  <td>{row.mode}</td>
                  <td>{row.standIns}</td>
                  <td>{row.residents}</td>
                  <td>
                    {Object.entries(row.values)
                      .map(([name, value]) => `${name}=${value}`)
                      .join(" ") || "-"}
                  </td>
                  <td>{row.opensAt || "when run"}</td>
                  <td>{row.closesAt || "when run"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

export function PlanPage() {
  const [path, setPath] = useState("");
  const [asked, setAsked] = useState("");
  const answer = useQuery({
    queryKey: ["plan", asked],
    queryFn: () => api.plan(asked),
    enabled: asked !== "",
  });
  return (
    <>
      <Title about="Read a plan, as validate and table do, before anything runs. The path is under the folder this app was opened on.">
        A plan's table
      </Title>
      <form
        className="mb-6 flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setAsked(path.trim());
        }}
      >
        <label className="text-sm">
          The plan's path
          <input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder="who-steers/plan.yaml"
            className="mt-1 block w-96 rounded border border-slate-300 p-2 font-mono"
          />
        </label>
        <button type="submit" className="rounded bg-primary px-3 py-2 text-sm text-white">
          Read it
        </button>
      </form>
      {answer.isFetching && <Notice>Reading the plan...</Notice>}
      {answer.isError && <Notice>There's no plan at that path under this folder.</Notice>}
      {answer.data && <PlanReport answer={answer.data} />}
    </>
  );
}
