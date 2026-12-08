import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, type Job } from "../api.ts";
import { Notice, Title } from "../components/Shell.tsx";

/** How often a page with a job waiting or running looks again. */
export const JOB_EVERY_MS = 2_000;

export const going = (jobs: Job[]) =>
  jobs.some((job) => job.state === "waiting" || job.state === "running");

const STATE_STYLE: Record<Job["state"], string> = {
  waiting: "text-slate-600",
  running: "text-amber-800",
  stopped: "text-amber-800",
  done: "text-green-800",
  failed: "text-red-800",
};

const KIND: Record<Job["kind"], string> = {
  simulate: "simulation",
  sweep: "sweep",
  launch: "launch",
};

/** A lab's jobs, newest first, with their state and, for a failed one, why. */
export function JobsTable({ jobs }: { jobs: Job[] }) {
  if (jobs.length === 0) return <Notice>No jobs yet. Start one from an uploaded plan.</Notice>;
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-slate-300 text-left text-slate-600">
          <th className="py-2">Asked</th>
          <th>What</th>
          <th>By</th>
          <th>State</th>
          <th>Why it failed</th>
        </tr>
      </thead>
      <tbody>
        {jobs.map((job) => (
          <tr key={job.id} className="border-b border-slate-200">
            <td className="py-1">
              <Link to="/jobs/$job" params={{ job: job.id }} className="text-primary underline">
                {job.askedAt.slice(0, 19).replace("T", " ")}
              </Link>
            </td>
            <td>
              {KIND[job.kind]} of <span className="font-mono">{job.path}</span>
              {job.run && (
                <>
                  {" "}
                  as <span className="font-mono">{job.run}</span>
                </>
              )}
            </td>
            <td>{job.by}</td>
            <td className={STATE_STYLE[job.state]}>{job.state}</td>
            <td>{job.reason ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function JobsPage() {
  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: api.jobs,
    refetchInterval: (query) => (going(query.state.data ?? []) ? JOB_EVERY_MS : false),
  });
  return (
    <>
      <Title about="Simulations and sweeps this lab asked for, run one at a time by the worker.">
        Jobs
      </Title>
      {jobs.isPending && <Notice>Reading the jobs...</Notice>}
      {jobs.isError && <Notice>The jobs couldn't be read: {jobs.error.message}</Notice>}
      {jobs.data && <JobsTable jobs={jobs.data} />}
    </>
  );
}
