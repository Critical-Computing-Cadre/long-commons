import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Me } from "../api.ts";
import { Title } from "../components/Shell.tsx";

const field = "mt-1 block w-full rounded border border-slate-300 p-2";

const FIELDS = [
  ["name", "Your lab's name", "text"],
  ["slug", "A short name for it, in lower-case letters, digits and dashes", "text"],
  ["institution", "Your institution", "text"],
  ["web", "Your lab's web page (optional)", "url"],
  ["study", "What you want to study with the Long Commons", "textarea"],
  ["person", "Your name", "text"],
  ["email", "Your email", "email"],
  ["password", "A password, at least 12 characters", "password"],
] as const;

type Application = Record<(typeof FIELDS)[number][0], string>;

/**
 * A lab applies, on a hosted Long Commons. It can sign in at once, and waits for an operator to
 * approve it before it has runs.
 */
export function ApplyPage({
  onBack,
  onApplied,
}: {
  onBack: () => void;
  onApplied: (me: Me) => void;
}) {
  const [form, setForm] = useState<Application>(
    Object.fromEntries(FIELDS.map(([key]) => [key, ""])) as Application,
  );
  const apply = useMutation({
    mutationFn: () => {
      const { web, ...rest } = form;
      return api.apply({ ...rest, ...(web.trim() ? { web: web.trim() } : {}) });
    },
    onSuccess: onApplied,
  });
  return (
    <div className="mx-auto max-w-lg">
      <Title about="Whoever runs this Long Commons approves each lab. Until then, you can sign in and wait.">
        Apply for your lab
      </Title>
      <form
        className="flex flex-col gap-3 rounded border border-slate-200 bg-white p-4"
        onSubmit={(event) => {
          event.preventDefault();
          apply.mutate();
        }}
      >
        {FIELDS.map(([key, label, type]) => (
          <label key={key} htmlFor={`apply-${key}`} className="text-sm">
            {label}
            {type === "textarea" ? (
              <textarea
                id={`apply-${key}`}
                required
                value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                className={field}
              />
            ) : (
              <input
                id={`apply-${key}`}
                type={type}
                required={key !== "web"}
                minLength={key === "password" ? 12 : undefined}
                value={form[key]}
                onChange={(event) => setForm({ ...form, [key]: event.target.value })}
                className={field}
              />
            )}
          </label>
        ))}
        {apply.isError && (
          <p role="alert" className="text-sm text-red-700">
            {apply.error.message}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={apply.isPending}
            className="rounded bg-primary px-3 py-2 text-sm text-white disabled:opacity-50"
          >
            Apply
          </button>
          <button type="button" onClick={onBack} className="rounded border px-3 py-2 text-sm">
            Back to signing in
          </button>
        </div>
      </form>
    </div>
  );
}
