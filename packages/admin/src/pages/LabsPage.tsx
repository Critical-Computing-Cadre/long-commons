import type { Me } from "../api.ts";
import { Title } from "../components/Shell.tsx";

type Lab = Extract<Me, { mode: "signed-in" }>["labs"][number];

/** The labs someone is in, to pick one. */
export function LabList({ labs, onPick }: { labs: Lab[]; onPick: (slug: string) => void }) {
  return (
    <div className="mx-auto max-w-lg">
      <Title about="You're in more than one lab. Pick the one to work in: you can switch later.">
        Your labs
      </Title>
      <ul className="flex flex-col gap-2">
        {labs.map((lab) => (
          <li key={lab.slug}>
            <button
              type="button"
              onClick={() => onPick(lab.slug)}
              className="w-full rounded border border-slate-200 bg-white p-3 text-left hover:border-primary"
            >
              <span className="font-medium">{lab.name}</span>{" "}
              <span className="text-sm text-slate-600">
                ({lab.slug}), as {lab.role === "owner" ? "an" : "a"} {lab.role}
              </span>
              {lab.status === "pending" && (
                <span className="block text-sm text-amber-700">It's waiting for approval.</span>
              )}
              {lab.status === "suspended" && (
                <span className="block text-sm text-red-700">
                  It's suspended: its runs can be read, not changed.
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
