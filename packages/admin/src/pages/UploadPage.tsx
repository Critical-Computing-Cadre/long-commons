import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  api,
  type Checked,
  type JobAsk,
  platformRefusal,
  type RunSummary,
  type UploadSummary,
} from "../api.ts";
import { canRunJobs, useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";
import { PlanReport } from "./PlanPage.tsx";

/** The name a new run is offered: its line, and one more than the lab's runs of that line. */
export const suggestedRun = (line: string, runs: RunSummary[]) =>
  `${line}-${runs.filter((run) => run.line === line).length + 1}`;

/** Asking for a simulation: the run's name, offered, and the button. */
/** The run name the field shows: the suggestion, until the person types their own. */
export const shownRun = (typed: string | null, suggested: string) => typed ?? suggested;

function SimulateForm({
  suggested,
  onSimulate,
}: {
  suggested: string;
  onSimulate?: ((run: string) => void) | undefined;
}) {
  // Null until the person types: the suggestion can change when the lab's runs arrive or refresh.
  const [typed, setTyped] = useState<string | null>(null);
  const run = shownRun(typed, suggested);
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSimulate?.(run.trim());
      }}
    >
      <label className="text-sm">
        The run's name
        <input
          value={run}
          onChange={(event) => setTyped(event.target.value)}
          className="mt-1 block w-64 rounded border border-slate-300 p-2 font-mono"
        />
      </label>
      <button type="submit" className="rounded bg-primary px-3 py-2 text-sm text-white">
        Simulate
      </button>
    </form>
  );
}

/** What a plan or a sweep can do here: run, or why it can't. */
function Action({
  each,
  runs,
  canRun,
  onAsk,
}: {
  each: Checked;
  runs: RunSummary[];
  canRun: boolean;
  onAsk?: ((ask: Omit<JobAsk, "upload">) => void) | undefined;
}) {
  if (each.problems.length > 0) return null;
  if (each.platform !== "fake") {
    return <Notice>{platformRefusal(each.platform ?? "another platform")}</Notice>;
  }
  if (!canRun) return null;
  if (each.kind === "sweep") {
    return (
      <button
        type="button"
        className="self-start rounded bg-primary px-3 py-2 text-sm text-white"
        onClick={() => onAsk?.({ kind: "sweep", path: each.path })}
      >
        Sweep
      </button>
    );
  }
  const suggested = suggestedRun(each.line ?? "run", runs);
  return (
    <SimulateForm
      suggested={suggested}
      onSimulate={(run) => onAsk?.({ kind: "simulate", path: each.path, run })}
    />
  );
}

/**
 * Each plan and sweep in an upload: its problems, warnings and table, as validate and table give
 * them, and for an editor, a way to run it on the fake platform.
 */
export function UploadReport({
  upload,
  runs,
  canRun,
  onAsk,
}: {
  upload: UploadSummary;
  runs: RunSummary[];
  canRun: boolean;
  onAsk?: (ask: Omit<JobAsk, "upload">) => void;
}) {
  if (upload.checked.length === 0) {
    return <Notice>This upload has no plan or sweep: no YAML file with a line, or a grid.</Notice>;
  }
  return (
    <div className="flex flex-col gap-8">
      {upload.checked.map((each) => (
        <section key={each.path} className="flex flex-col gap-3">
          <h2 className="text-lg font-medium">
            <span className="font-mono">{each.path}</span>{" "}
            <span className="text-sm font-normal text-slate-600">
              {each.kind === "sweep" ? "a sweep" : "a plan"}
              {each.line && <>, line {each.line}</>}
              {each.problems.length === 0 && (
                <>
                  , {each.worlds} {each.kind === "sweep" ? "worlds in all" : "simulated worlds"}
                </>
              )}
            </span>
          </h2>
          <Action each={each} runs={runs} canRun={canRun} onAsk={onAsk} />
          <PlanReport
            answer={{
              version: each.version,
              rows: each.rows,
              problems: each.problems,
              warnings: each.warnings,
            }}
          />
        </section>
      ))}
    </div>
  );
}

export function UploadPage({ id }: { id: string }) {
  const session = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const upload = useQuery({ queryKey: ["upload", id], queryFn: () => api.upload(id) });
  const runs = useQuery({ queryKey: ["runs"], queryFn: api.runs });
  const ask = useMutation({
    mutationFn: (request: Omit<JobAsk, "upload">) => api.askJob({ ...request, upload: id }),
    onSuccess: async (job) => {
      await client.invalidateQueries({ queryKey: ["jobs"] });
      await navigate({ to: "/jobs/$job", params: { job: job.id } });
    },
  });
  return (
    <>
      <Title
        about={
          upload.data
            ? `Uploaded by ${upload.data.by}. Jobs run on the fake platform with scripted minds: no model is called.`
            : undefined
        }
      >
        {upload.data?.name ?? "An upload"}
      </Title>
      {ask.isError && (
        <p role="alert" className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm">
          {ask.error.message}
        </p>
      )}
      {upload.isPending && <Notice>Reading the upload...</Notice>}
      {upload.isError && <Notice>There's no such upload.</Notice>}
      {upload.data && (
        <UploadReport
          upload={upload.data}
          runs={runs.data ?? []}
          canRun={canRunJobs(session) && !ask.isPending}
          onAsk={(request) => ask.mutate(request)}
        />
      )}
    </>
  );
}
