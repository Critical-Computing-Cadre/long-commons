import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, type Job } from "../api.ts";
import { CsvTable } from "../components/CsvTable.tsx";
import { Notice, Title } from "../components/Shell.tsx";
import { saveFile } from "../zip.ts";
import { going, JOB_EVERY_MS } from "./JobsPage.tsx";

/** A sweep's files, in the order a person wants them. */
const SWEEP_FILES = ["steady.csv", "norms.csv", "points.jsonl"];

/** One job: its state, why it failed, its run or its sweep's table, and its log. */
export function JobReport({ job, files }: { job: Job; files: { path: string; text: string }[] }) {
  const steady = files.find((file) => file.path === "steady.csv");
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p>
        A {job.kind === "simulate" ? "simulation" : job.kind} of{" "}
        <span className="font-mono">{job.path}</span>, asked by {job.by}:{" "}
        <strong>{job.state}</strong>
        {job.attempts > 1 && <> (taken {job.attempts} times: a worker stopped partway)</>}.
      </p>
      {job.reason && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 p-3">
          {job.reason}
        </p>
      )}
      {job.kind === "simulate" && job.run && job.state === "done" && (
        <p>
          <Link to="/runs/$run" params={{ run: job.run }} className="text-primary underline">
            Open the run {job.run}
          </Link>
          , with its measures.
        </p>
      )}
      {files.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {SWEEP_FILES.map((name) => {
              const file = files.find((each) => each.path === name);
              return file ? (
                <button
                  key={name}
                  type="button"
                  className="rounded border border-slate-300 bg-white px-3 py-1"
                  onClick={() => saveFile(name, file.text, "text/csv")}
                >
                  Download {name}
                </button>
              ) : null;
            })}
          </div>
          {steady && (
            <>
              <h2 className="font-medium">Where each world ended up (steady.csv)</h2>
              <CsvTable csv={steady.text} />
            </>
          )}
        </section>
      )}
      {job.log !== undefined && job.log !== "" && (
        <section>
          <h2 className="mb-1 font-medium">What it printed</h2>
          <pre className="max-h-96 overflow-auto rounded border border-slate-200 bg-white p-3 text-xs">
            {job.log}
          </pre>
        </section>
      )}
    </div>
  );
}

export function JobPage({ id }: { id: string }) {
  const job = useQuery({
    queryKey: ["job", id],
    queryFn: () => api.job(id),
    refetchInterval: (query) =>
      query.state.data && going([query.state.data]) ? JOB_EVERY_MS : false,
  });
  const sweepDone = job.data?.kind === "sweep" && job.data.state === "done";
  const files = useQuery({
    queryKey: ["job-files", id],
    queryFn: () => api.jobFiles(id),
    enabled: sweepDone,
  });
  return (
    <>
      <Title>A job</Title>
      {job.isPending && <Notice>Reading the job...</Notice>}
      {job.isError && <Notice>There's no such job.</Notice>}
      {job.data && <JobReport job={job.data} files={files.data ?? []} />}
    </>
  );
}
