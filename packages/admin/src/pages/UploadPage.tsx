import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  api,
  type Checked,
  type JobAsk,
  platformRefusal,
  type RunSummary,
  type Signoff,
  type UploadSummary,
} from "../api.ts";
import { canLaunch, canRunJobs, useSession } from "../components/Session.tsx";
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

const ROLE: Record<Signoff["models"][number]["role"], string> = {
  residents: "Residents",
  content: "Content check",
  checker: "Checker",
  coder: "Coder",
};

const PAID: Record<"lab" | "host", string> = { lab: "your lab's key", host: "the host's key" };

/**
 * What an owner reads before a launch is made: the human worlds and their batches, the warnings,
 * whose key pays for each model, the grant it uses, and anything that would refuse it. With a
 * refusal, the confirm can't be pressed.
 */
export function LaunchSignoff({
  signoff,
  suggested,
  onConfirm,
  busy = false,
}: {
  signoff: Signoff;
  suggested: string;
  onConfirm?: ((run: string) => void) | undefined;
  busy?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const run = shownRun(typed, suggested);
  const refused = signoff.refusals.length > 0;
  return (
    <form
      aria-label="Launch sign-off"
      className="flex flex-col gap-3 rounded border border-slate-300 p-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (!refused) onConfirm?.(run.trim());
      }}
    >
      <h3 className="font-medium">Read this before you launch</h3>
      {refused && (
        <section
          aria-label="Why it can't launch"
          className="rounded border border-red-200 bg-red-50 p-3"
        >
          <ul className="list-disc pl-5">
            {signoff.refusals.map((refusal) => (
              <li key={refusal}>{refusal}</li>
            ))}
          </ul>
        </section>
      )}
      {signoff.warnings.length > 0 && (
        <section aria-label="Warnings" className="rounded border border-amber-200 bg-amber-50 p-3">
          <ul className="list-disc pl-5">
            {signoff.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      )}
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-600">
            <th className="py-1">World</th>
            <th>Arm</th>
            <th>Batch</th>
            <th>Residents</th>
            <th>Opens</th>
            <th>Closes</th>
          </tr>
        </thead>
        <tbody>
          {signoff.rows.map((row) => (
            <tr key={row.key} className="border-b border-slate-200">
              <td className="py-1">{row.key}</td>
              <td>{row.arm}</td>
              <td>{row.batch ?? 1}</td>
              <td>{row.residents}</td>
              <td>{row.opensAt}</td>
              <td>{row.closesAt}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="list-disc pl-5">
        {signoff.batches.map((each) => (
          <li key={each.batch}>
            Batch {each.batch} opens at {each.opensAt}.
          </li>
        ))}
      </ul>
      <section aria-label="Models">
        <h4 className="font-medium">Models</h4>
        <ul className="list-disc pl-5">
          {signoff.models.map((model) => (
            <li key={model.role}>
              {ROLE[model.role]}: <span className="font-mono">{model.name}</span>,{" "}
              {model.paidBy ? `paid by ${PAID[model.paidBy]}` : "no key pays for it"}
            </li>
          ))}
        </ul>
      </section>
      <p>
        {signoff.grant ? (
          <>
            Truman grant for {signoff.grant.study}, ending{" "}
            <span className="font-mono">{signoff.grant.last4}</span>
            {signoff.grant.url && (
              <>
                , at <span className="font-mono">{signoff.grant.url}</span>
              </>
            )}
            .
          </>
        ) : (
          "No Truman grant for this plan's study."
        )}
      </p>
      <label>
        The run's name
        <input
          value={run}
          onChange={(event) => setTyped(event.target.value)}
          className="mt-1 block w-64 rounded border border-slate-300 p-2 font-mono"
        />
      </label>
      <button
        type="submit"
        disabled={refused || busy}
        className="self-start rounded bg-primary px-3 py-2 text-white disabled:opacity-50"
      >
        Confirm launch
      </button>
    </form>
  );
}

/** The Launch button, which asks for the sign-off and shows it. */
function LaunchPanel({
  upload,
  path,
  suggested,
  onConfirm,
}: {
  upload: string;
  path: string;
  suggested: string;
  onConfirm?: ((run: string) => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const signoff = useQuery({
    queryKey: ["signoff", upload, path],
    queryFn: () => api.signoff(upload, path),
    enabled: open,
    gcTime: 0,
  });
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        className="self-start rounded bg-primary px-3 py-2 text-sm text-white"
        onClick={() => setOpen(true)}
      >
        Launch
      </button>
      {open && signoff.isPending && <Notice>Reading the sign-off...</Notice>}
      {open && signoff.isError && <Notice>{signoff.error.message}</Notice>}
      {open && signoff.data && (
        <LaunchSignoff signoff={signoff.data} suggested={suggested} onConfirm={onConfirm} />
      )}
    </div>
  );
}

/** What a plan or a sweep can do here: run, or why it can't. */
function Action({
  each,
  upload,
  runs,
  canRun,
  mayLaunch,
  onAsk,
}: {
  each: Checked;
  upload: string;
  runs: RunSummary[];
  canRun: boolean;
  mayLaunch: boolean;
  onAsk?: ((ask: Omit<JobAsk, "upload">) => void) | undefined;
}) {
  if (each.problems.length > 0) return null;
  if (each.platform !== "fake") {
    const human = each.kind === "plan" && each.rows.some((row) => row.mode === "human");
    return (
      <>
        <Notice>{platformRefusal(each.platform ?? "another platform")}</Notice>
        {human && mayLaunch && (
          <LaunchPanel
            upload={upload}
            path={each.path}
            suggested={suggestedRun(each.line ?? "run", runs)}
            onConfirm={(run) => onAsk?.({ kind: "launch", path: each.path, run })}
          />
        )}
      </>
    );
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
  mayLaunch = false,
  onAsk,
}: {
  upload: UploadSummary;
  runs: RunSummary[];
  canRun: boolean;
  /** An owner of an approved lab, who may launch a plan's human worlds. */
  mayLaunch?: boolean;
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
          <Action
            each={each}
            upload={upload.id}
            runs={runs}
            canRun={canRun}
            mayLaunch={mayLaunch}
            onAsk={onAsk}
          />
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
          mayLaunch={canLaunch(session) && !ask.isPending}
          onAsk={(request) => ask.mutate(request)}
        />
      )}
    </>
  );
}
