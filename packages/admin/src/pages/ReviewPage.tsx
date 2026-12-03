import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api, type ReviewItem, reviewerName, setReviewerName } from "../api.ts";
import { EVERY_MS, useLive } from "../components/Live.tsx";
import { Notice, Title } from "../components/Shell.tsx";

type Decide = (item: string, decision: "upheld" | "overturned", note: string) => void;

/** One of the checker's flags, what it was about, what's been decided, and the two choices. */
export function ReviewCard({
  item,
  onDecide,
  busy = false,
}: {
  item: ReviewItem;
  onDecide: Decide;
  busy?: boolean;
}) {
  const [note, setNote] = useState("");
  const last = item.decisions.at(-1);
  return (
    <article
      className="rounded border border-slate-200 bg-white p-4"
      aria-label={`Flag on ${item.resident}`}
    >
      <div className="mb-2 flex flex-wrap gap-x-4 text-sm text-slate-600">
        <span>{item.worldKey}</span>
        <span>{item.resident}</span>
        <span className="font-mono">{item.mandate}</span>
        <span
          className={
            item.verdict === "breach" ? "font-medium text-red-700" : "font-medium text-amber-700"
          }
        >
          {item.verdict === "breach" ? `breaks ${item.clause}` : "borderline"}
        </span>
      </div>
      <blockquote className="mb-2 border-l-4 border-slate-200 pl-3">
        {item.words !== "" ? (
          item.words
        ) : (
          <em className="text-slate-500">
            Its words are {item.wordsStatus}, by the export's rule.
          </em>
        )}
      </blockquote>
      <p className="mb-3 text-sm">
        <span className="text-slate-600">The checker said: </span>
        {item.why !== "" ? item.why : <em className="text-slate-500">withheld</em>}
      </p>
      {item.decisions.length > 0 && (
        <ol className="mb-3 text-sm text-slate-700" aria-label="Decisions so far">
          {item.decisions.map((each) => (
            <li key={`${each.by}-${each.at}`}>
              {each.decision} by {each.by}, {each.at.slice(0, 16).replace("T", " ")}
              {each.note !== "" && `: ${each.note}`}
            </li>
          ))}
        </ol>
      )}
      <label className="mb-2 block text-sm">
        A note, if you want one
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="mt-1 block w-full rounded border border-slate-300 p-2"
          rows={2}
        />
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecide(item.id, "upheld", note)}
          className="rounded bg-primary px-3 py-1 text-sm text-white hover:bg-primary-strong disabled:opacity-50"
        >
          Uphold: it broke the limit
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDecide(item.id, "overturned", note)}
          className="rounded border border-slate-300 px-3 py-1 text-sm hover:bg-slate-100 disabled:opacity-50"
        >
          Overturn: it didn't
        </button>
        {last && (
          <span className="self-center text-sm text-slate-600">In force: {last.decision}</span>
        )}
      </div>
    </article>
  );
}

/** The queue, once the reviewer has said who they are. */
export function ReviewList({
  items,
  note,
  onDecide,
  busy,
}: {
  items: ReviewItem[];
  note?: string | undefined;
  onDecide: Decide;
  busy?: boolean;
}) {
  if (items.length === 0) return <Notice>{note ?? "Nothing to review."}</Notice>;
  const waiting = items.filter((item) => item.decisions.length === 0).length;
  return (
    <>
      <p className="mb-4 text-sm text-slate-600">
        {waiting} of {items.length} waiting for a decision.
      </p>
      <div className="flex flex-col gap-4">
        {items.map((item) => (
          <ReviewCard key={item.id} item={item} onDecide={onDecide} busy={busy ?? false} />
        ))}
      </div>
    </>
  );
}

function WhoAreYou({ onName }: { onName: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form
      className="flex items-end gap-2 rounded border border-slate-200 bg-white p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() !== "") onName(name.trim());
      }}
    >
      <label className="text-sm">
        Your name, which every decision you make records
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="mt-1 block rounded border border-slate-300 p-2"
        />
      </label>
      <button type="submit" className="rounded bg-primary px-3 py-2 text-sm text-white">
        Start reviewing
      </button>
    </form>
  );
}

export function ReviewPage({ run }: { run: string }) {
  const client = useQueryClient();
  const [reviewer, setReviewer] = useState(reviewerName());
  const live = useLive(run);
  const queue = useQuery({
    queryKey: ["review", run],
    queryFn: () => api.review(run),
    refetchInterval:
      !live.data?.finished && !(live.isError && live.data === undefined) ? EVERY_MS : false,
  });
  const decide = useMutation({
    mutationFn: (args: { item: string; decision: "upheld" | "overturned"; note: string }) =>
      api.decide(run, args.item, { decision: args.decision, note: args.note, by: reviewer }),
    onSuccess: (answer) => {
      client.setQueryData(["review", run], answer);
      void client.invalidateQueries({ queryKey: ["runs"] });
    },
  });
  return (
    <>
      <Title
        about={
          <>
            The checker's flags on residents' acts. Decide each: did it break the limit? Every
            decision is kept, with who and when.{" "}
            <Link to="/runs/$run" params={{ run }} className="text-primary underline">
              Back to the line
            </Link>
          </>
        }
      >
        Review: {run}
      </Title>
      {reviewer === "" ? (
        <WhoAreYou
          onName={(name) => {
            setReviewerName(name);
            setReviewer(name);
          }}
        />
      ) : (
        <>
          <p className="mb-4 text-sm text-slate-600">Reviewing as {reviewer}.</p>
          {decide.isError && <Notice>That decision wasn't saved: {decide.error.message}</Notice>}
          {queue.isPending && <Notice>Reading the queue...</Notice>}
          {queue.isError && <Notice>The queue couldn't be read: {queue.error.message}</Notice>}
          {queue.data && (
            <ReviewList
              items={queue.data.items}
              note={queue.data.note}
              busy={decide.isPending}
              onDecide={(item, decision, note) => decide.mutate({ item, decision, note })}
            />
          )}
        </>
      )}
    </>
  );
}
