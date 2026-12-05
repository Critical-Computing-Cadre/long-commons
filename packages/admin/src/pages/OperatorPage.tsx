import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type OperatorLab } from "../api.ts";
import { useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";

/** Every lab, those waiting first, with what it said when it applied and counts only. */
export function OperatorTable({
  labs,
  onStatus,
}: {
  labs: OperatorLab[];
  onStatus: (slug: string, status: OperatorLab["status"]) => void;
}) {
  return (
    <ul className="flex flex-col gap-3">
      {labs.map((lab) => (
        <li key={lab.slug} className="rounded border border-slate-200 bg-white p-4 text-sm">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-medium">{lab.name}</span>
            <span className="text-slate-600">({lab.slug})</span>
            <span
              className={
                lab.status === "pending"
                  ? "text-amber-700"
                  : lab.status === "suspended"
                    ? "text-red-700"
                    : "text-slate-600"
              }
            >
              {lab.status}
            </span>
            <span className="ml-auto flex gap-2">
              {lab.status !== "approved" && (
                <button
                  type="button"
                  className="underline"
                  onClick={() => onStatus(lab.slug, "approved")}
                >
                  {lab.status === "pending" ? "Approve" : "Reinstate"}
                </button>
              )}
              {lab.status !== "suspended" && (
                <button
                  type="button"
                  className="underline"
                  onClick={() => onStatus(lab.slug, "suspended")}
                >
                  Suspend
                </button>
              )}
            </span>
          </div>
          {lab.application && (
            <p className="mt-1 text-slate-700">
              {lab.application.institution}
              {lab.application.web && <> · {lab.application.web}</>}
              {lab.application.study && <> · {lab.application.study}</>}
            </p>
          )}
          <p className="mt-1 text-slate-700">
            Owners:{" "}
            {lab.owners.map((owner) => `${owner.name} <${owner.email}>`).join(", ") || "none"}
          </p>
          <p className="mt-1 text-slate-600">
            {lab.counts.runs} runs, {lab.counts.worlds} worlds, {lab.counts.modelCalls} model calls
            {lab.counts.lastSaved && (
              <>, last saved {lab.counts.lastSaved.slice(0, 16).replace("T", " ")}</>
            )}
          </p>
          <p className="mt-1 text-slate-600">
            {lab.counts.uploads} uploads, {lab.counts.jobsWaiting}{" "}
            {lab.counts.jobsWaiting === 1 ? "job" : "jobs"} waiting, {lab.counts.jobsRunning}{" "}
            running, {lab.counts.jobsFailedToday} failed today
          </p>
        </li>
      ))}
    </ul>
  );
}

/** The operator's page: approving, suspending and reinstating labs. It never opens a run. */
export function OperatorPage() {
  const { me } = useSession();
  const client = useQueryClient();
  const operator = me.mode === "signed-in" && me.operator;
  const labs = useQuery({ queryKey: ["operator"], queryFn: api.operatorLabs, enabled: operator });
  const change = useMutation({
    mutationFn: (args: { slug: string; status: OperatorLab["status"] }) =>
      api.setLabStatus(args.slug, args.status),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["operator"] }),
  });
  if (!operator) return <Notice>This page is for whoever runs this Long Commons.</Notice>;
  return (
    <>
      <Title about="Every lab, those waiting first. Counts only: no run's content is shown here.">
        Operator
      </Title>
      {change.isError && <Notice>That didn't change: {change.error.message}</Notice>}
      {labs.isError && <Notice>The labs couldn't be read: {labs.error.message}</Notice>}
      {labs.data && (
        <OperatorTable
          labs={labs.data}
          onStatus={(slug, status) => change.mutate({ slug, status })}
        />
      )}
    </>
  );
}
