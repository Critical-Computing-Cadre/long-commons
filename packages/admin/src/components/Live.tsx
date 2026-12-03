import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import {
  ApiError,
  api,
  type ControlRequest,
  isSignedIn,
  type LiveView,
  reviewerName,
  setReviewerName,
} from "../api.ts";
import { Notice } from "./Shell.tsx";

/** A change a button asks for, before it's confirmed. */
export type Asked = Pick<ControlRequest, "what" | "level" | "target" | "dollars">;

/** How often a run that's going is read again. */
export const EVERY_MS = 15_000;

const dollars = (amount: number) => `$${amount.toFixed(2)}`;
const named = (asked: Asked) => (asked.target === "" ? "the line" : asked.target);

/** What a change will do, in words, before anyone confirms it. */
export function describeChange(asked: Asked): string {
  const who = named(asked);
  if (asked.what === "budget") {
    return `Set ${who}'s budget to ${dollars(asked.dollars ?? 0)}. It replaces the plan's, and residents it covers go quiet once it's spent.`;
  }
  if (asked.what === "pause") {
    const whom = asked.level === "resident" ? "its" : "their";
    return `Pause ${who}: ${whom} next turn is skipped, and every one after, until unpaused. Batches still open, and the checker keeps checking.`;
  }
  return `Unpause ${who}. Any other switch over its residents still holds.`;
}

/** The second step of every action: what it will do, a reason, the person's name, and Confirm. */
export function ControlStep({
  change,
  name,
  signedIn = false,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  change: Asked;
  name: string;
  /** Signed in, the change records the account's name, so none is asked for. */
  signedIn?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: (why: string, name: string) => void;
  onCancel: () => void;
}) {
  const [why, setWhy] = useState("");
  const [who, setWho] = useState(name);
  return (
    <form
      aria-label="Confirm a change"
      className="mb-6 rounded border border-amber-300 bg-amber-50 p-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        if (who.trim() !== "") onConfirm(why.trim(), who.trim());
      }}
    >
      <p className="mb-3 font-medium">{describeChange(change)}</p>
      <label className="mb-2 block">
        Why (optional)
        <input
          className="mt-1 block w-full rounded border border-slate-300 p-1"
          value={why}
          onChange={(event) => setWhy(event.target.value)}
        />
      </label>
      {!signedIn && (
        <label className="mb-3 block">
          Your name, which the change records
          <input
            className="mt-1 block w-full rounded border border-slate-300 p-1"
            value={who}
            required
            onChange={(event) => setWho(event.target.value)}
          />
        </label>
      )}
      {error && (
        <p role="alert" className="mb-2 text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || who.trim() === ""}
          className="rounded bg-primary px-3 py-1 text-white disabled:opacity-50"
        >
          Confirm
        </button>
        <button type="button" onClick={onCancel} className="rounded border px-3 py-1">
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A small button that asks for a change; the change happens only once confirmed. */
function Ask({ label, name, onClick }: { label: string; name?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name ?? label}
      className="rounded border border-slate-300 px-2 py-0.5 text-xs hover:bg-slate-100"
    >
      {label}
    </button>
  );
}

/** A budget field and its button. */
function SetBudget({
  level,
  target,
  onAct,
}: {
  level: "line" | "world";
  target: string;
  onAct: (asked: Asked) => void;
}) {
  const [amount, setAmount] = useState("");
  return (
    <span className="inline-flex items-center gap-1">
      <input
        aria-label={`Budget for ${target === "" ? "the line" : target}, in dollars`}
        inputMode="decimal"
        className="w-16 rounded border border-slate-300 px-1 text-xs"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
      />
      <Ask
        label="Set budget"
        onClick={() => {
          const value = Number(amount);
          if (amount.trim() !== "" && Number.isFinite(value) && value >= 0) {
            onAct({ what: "budget", level, target, dollars: value });
          }
        }}
      />
    </span>
  );
}

/** A run as it goes. With `onAct`, each switch has a button, unless the run has finished. */
export function LiveRun({
  run,
  view,
  onAct,
}: {
  run: string;
  view: LiveView;
  onAct: (asked: Asked) => void;
}) {
  const acting = !view.finished;
  const { switches } = view;
  /** A world past the plan's removal, by its own clock as last seen. */
  const removed = (world: LiveView["worlds"][number]) =>
    world.removedFrom !== null &&
    world.seenAt !== null &&
    Date.parse(world.seenAt) >= Date.parse(world.removedFrom);
  return (
    <section aria-labelledby="live" className="mb-10 flex flex-col gap-6">
      <div>
        <h2 id="live" className="text-lg font-medium">
          As it goes
        </h2>
        <p role="status" className="text-sm text-slate-700">
          {view.health.text}
        </p>
        {!acting && (
          <p className="text-sm text-slate-600">
            This run has finished, so its switches can't change.
          </p>
        )}
        {acting && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <Ask
              label={switches.line ? "Unpause the line" : "Pause the line"}
              onClick={() =>
                onAct({ what: switches.line ? "unpause" : "pause", level: "line", target: "" })
              }
            />
            {view.prices && <SetBudget level="line" target="" onAct={onAct} />}
          </div>
        )}
      </div>

      <table className="w-full border-collapse text-sm">
        <caption className="mb-1 text-left font-medium">Batches</caption>
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-600">
            <th className="py-1">Batch</th>
            <th>Opens</th>
            <th>Closes</th>
            <th>Status</th>
            <th>Join link</th>
          </tr>
        </thead>
        <tbody>
          {view.batches.map((batch) => (
            <tr key={batch.batch} className="border-b border-slate-200">
              <td className="py-1">{batch.batch}</td>
              <td>{batch.opensAt}</td>
              <td>{batch.closesAt}</td>
              <td>{batch.status}</td>
              <td className="break-all">
                {batch.joinLink ?? "-"}
                {batch.joinLink && (
                  <>
                    {" "}
                    <Ask
                      label="Copy"
                      onClick={() => {
                        void navigator.clipboard?.writeText(batch.joinLink ?? "");
                      }}
                    />
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <table className="w-full border-collapse text-sm">
        <caption className="mb-1 text-left font-medium">Worlds</caption>
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-600">
            <th className="py-1">World</th>
            <th>State, as last seen</th>
            <th>Spend</th>
            <th>Removal</th>
            <th>Residents</th>
          </tr>
        </thead>
        <tbody>
          {view.worlds.map((world) => {
            const mine = view.residents.filter((each) => each.world === world.key);
            return (
              <tr key={world.key} className="border-b border-slate-200 align-top">
                <td className="py-1">
                  {world.key}
                  {acting && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Ask
                        label={switches.worlds.includes(world.key) ? "Unpause" : "Pause"}
                        name={`${switches.worlds.includes(world.key) ? "Unpause" : "Pause"} ${world.key}`}
                        onClick={() =>
                          onAct({
                            what: switches.worlds.includes(world.key) ? "unpause" : "pause",
                            level: "world",
                            target: world.key,
                          })
                        }
                      />
                      {view.prices && <SetBudget level="world" target={world.key} onAct={onAct} />}
                    </div>
                  )}
                </td>
                <td>
                  {world.state ?? "not made yet"}
                  {world.seenAt && <div className="text-xs text-slate-500">at {world.seenAt}</div>}
                </td>
                <td>
                  {world.budget === null
                    ? dollars(world.spent)
                    : `${dollars(world.spent)} of ${dollars(world.budget)}`}
                </td>
                <td>{world.removedFrom ?? "-"}</td>
                <td>
                  {mine.length === 0
                    ? "-"
                    : mine.map((each) => (
                        <div key={each.username} className="flex flex-wrap items-center gap-1">
                          <span>
                            {each.username}: {each.quiet ?? "taking turns"}
                          </span>
                          {acting && !removed(world) && (
                            <Ask
                              label={
                                switches.residents.includes(`${world.key}/${each.username}`)
                                  ? "Unpause"
                                  : "Pause"
                              }
                              name={`${
                                switches.residents.includes(`${world.key}/${each.username}`)
                                  ? "Unpause"
                                  : "Pause"
                              } ${world.key}/${each.username}`}
                              onClick={() =>
                                onAct({
                                  what: switches.residents.includes(`${world.key}/${each.username}`)
                                    ? "unpause"
                                    : "pause",
                                  level: "resident",
                                  target: `${world.key}/${each.username}`,
                                })
                              }
                            />
                          )}
                        </div>
                      ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div>
        <h3 className="mb-1 font-medium">Notices, newest first</h3>
        {view.notices.length === 0 ? (
          <p className="text-sm text-slate-600">Nothing yet.</p>
        ) : (
          <ul className="list-disc pl-5 text-sm">
            {view.notices.map((notice, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: two notices can say the same thing, and a list read again is in the same order.
              <li key={`${index}-${notice.text}`}>
                {notice.text}
                {notice.kind === "flags" && (
                  <>
                    {" "}
                    <Link
                      to="/runs/$run/review"
                      params={{ run }}
                      className="text-primary underline"
                    >
                      review
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Whether a run is going, so its pages read it again every so often. */
export function useLive(run: string) {
  return useQuery({
    queryKey: ["live", run],
    queryFn: () => api.live(run),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
    // Read again until the run has finished, through a failed read too: only a run with no live
    // part (404) stops it.
    refetchInterval: (query) => {
      const { data, error } = query.state;
      if (data?.finished) return false;
      if (error instanceof ApiError && error.status === 404 && data === undefined) return false;
      return EVERY_MS;
    },
  });
}

/** The live part of a run's page: nothing for a run that isn't live or launched. */
export function LiveSection({ run }: { run: string }) {
  const client = useQueryClient();
  const live = useLive(run);
  const [asked, setAsked] = useState<Asked | null>(null);
  const act = useMutation({
    mutationFn: ({ change, why, by }: { change: Asked; why: string; by: string }) =>
      api.control(run, { ...change, why, by }),
    onSuccess: (view) => {
      client.setQueryData(["live", run], view);
      setAsked(null);
    },
  });
  if (live.isError && live.error instanceof ApiError && live.error.status === 404) return null;
  if (live.isPending) return <Notice>Reading how the run is going...</Notice>;
  if (live.isError)
    return <Notice>How the run is going couldn't be read: {live.error.message}</Notice>;
  return (
    <>
      {asked && (
        <ControlStep
          change={asked}
          name={reviewerName()}
          signedIn={isSignedIn()}
          busy={act.isPending}
          error={act.error ? act.error.message : null}
          onConfirm={(why, by) => {
            setReviewerName(by);
            act.mutate({ change: asked, why, by });
          }}
          onCancel={() => {
            act.reset();
            setAsked(null);
          }}
        />
      )}
      <LiveRun
        run={run}
        view={live.data}
        onAct={(change) => {
          // A new change starts clean: no error left from the last one.
          act.reset();
          setAsked(change);
        }}
      />
    </>
  );
}
