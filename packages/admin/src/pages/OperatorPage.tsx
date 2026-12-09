import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type OperatorLab } from "../api.ts";
import { useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";

/** Dollars with no more than two decimals. */
const dollars = (amount: number) => `$${Number(amount.toFixed(2))}`;

/** A lab's starter budget and what the host has paid, with a form to change the budget. */
function BudgetRow({
  lab,
  onBudget,
}: {
  lab: OperatorLab;
  onBudget: (slug: string, usd: number | null) => void;
}) {
  const [usd, setUsd] = useState(lab.starterBudgetUsd === null ? "" : String(lab.starterBudgetUsd));
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-600">
      <span>
        Starter budget: {lab.starterBudgetUsd === null ? "no limit" : dollars(lab.starterBudgetUsd)}
        , host paid {dollars(lab.hostUsedUsd)}, {lab.runsGoing}{" "}
        {lab.runsGoing === 1 ? "run" : "runs"} going, {lab.runsStopped} stopped
      </span>
      <form
        aria-label={`Starter budget of ${lab.slug}`}
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          const amount = Number(usd);
          if (usd.trim() !== "" && Number.isFinite(amount) && amount >= 0) {
            onBudget(lab.slug, amount);
          }
        }}
      >
        <input
          type="number"
          min="0"
          step="0.01"
          aria-label={`Dollars for ${lab.slug}`}
          value={usd}
          onChange={(event) => setUsd(event.target.value)}
          className="w-24 rounded border border-slate-300 p-1"
        />
        <button type="submit" className="underline">
          Set budget
        </button>
        <button
          type="button"
          className="underline"
          onClick={() => {
            setUsd("");
            onBudget(lab.slug, null);
          }}
        >
          No limit
        </button>
      </form>
    </div>
  );
}

/** A lab's cap on waiting jobs, with a form to change it. */
function JobCapRow({
  lab,
  onJobCap,
}: {
  lab: OperatorLab;
  onJobCap: (slug: string, cap: number | null) => void;
}) {
  const [cap, setCap] = useState(lab.jobCap === null ? "" : String(lab.jobCap));
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-600">
      <span>Job cap: {lab.jobCap === null ? "no limit" : `${lab.jobCap} waiting`}</span>
      <form
        aria-label={`Job cap of ${lab.slug}`}
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault();
          const count = Number(cap);
          if (cap.trim() !== "" && Number.isInteger(count) && count >= 1 && count <= 1000) {
            onJobCap(lab.slug, count);
          }
        }}
      >
        <input
          type="number"
          min="1"
          max="1000"
          step="1"
          aria-label={`Jobs waiting for ${lab.slug}`}
          value={cap}
          onChange={(event) => setCap(event.target.value)}
          className="w-24 rounded border border-slate-300 p-1"
        />
        <button type="submit" className="underline">
          Set cap
        </button>
        <button
          type="button"
          className="underline"
          onClick={() => {
            setCap("");
            onJobCap(lab.slug, null);
          }}
        >
          No cap
        </button>
      </form>
    </div>
  );
}

/** Every lab, those waiting first, with what it said when it applied and counts only. */
export function OperatorTable({
  labs,
  onStatus,
  onBudget,
  onJobCap,
}: {
  labs: OperatorLab[];
  onStatus: (slug: string, status: OperatorLab["status"]) => void;
  onBudget: (slug: string, usd: number | null) => void;
  onJobCap: (slug: string, cap: number | null) => void;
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
          <BudgetRow lab={lab} onBudget={onBudget} />
          <JobCapRow lab={lab} onJobCap={onJobCap} />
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
  const budget = useMutation({
    mutationFn: (args: { slug: string; usd: number | null }) =>
      api.setStarterBudget(args.slug, args.usd),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["operator"] }),
  });
  const jobCap = useMutation({
    mutationFn: (args: { slug: string; cap: number | null }) => api.setJobCap(args.slug, args.cap),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["operator"] }),
  });
  if (!operator) return <Notice>This page is for whoever runs this Long Commons.</Notice>;
  return (
    <>
      <Title about="Every lab, those waiting first. Counts only: no run's content is shown here.">
        Operator
      </Title>
      {budget.isError && <Notice>That budget didn't change: {budget.error.message}</Notice>}
      {jobCap.isError && <Notice>That cap didn't change: {jobCap.error.message}</Notice>}
      {change.isError && <Notice>That didn't change: {change.error.message}</Notice>}
      {labs.isError && <Notice>The labs couldn't be read: {labs.error.message}</Notice>}
      {labs.data && (
        <OperatorTable
          labs={labs.data}
          onStatus={(slug, status) => change.mutate({ slug, status })}
          onBudget={(slug, usd) => budget.mutate({ slug, usd })}
          onJobCap={(slug, cap) => jobCap.mutate({ slug, cap })}
        />
      )}
    </>
  );
}
