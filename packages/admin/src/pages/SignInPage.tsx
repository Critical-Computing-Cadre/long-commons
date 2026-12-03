import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Me } from "../api.ts";
import { Notice, Title } from "../components/Shell.tsx";
import { ApplyPage } from "./ApplyPage.tsx";

const field = "mt-1 block w-full rounded border border-slate-300 p-2";

/** The sign-in form, and, on a hosted Long Commons, the way to apply. */
export function SignInForm({
  hosted,
  labsExist,
  busy,
  error,
  onSignIn,
  onApply,
}: {
  hosted: boolean;
  labsExist: boolean;
  busy: boolean;
  error: string | null;
  onSignIn: (email: string, password: string) => void;
  onApply: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <div className="mx-auto max-w-sm">
      <Title about="The Long Commons, for the labs that use it.">Sign in</Title>
      {!labsExist && !hosted && (
        <Notice>There are no labs yet. On the server, run commons lab setup.</Notice>
      )}
      <form
        className="mt-4 flex flex-col gap-3 rounded border border-slate-200 bg-white p-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSignIn(email, password);
        }}
      >
        <label className="text-sm">
          Email
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={field}
          />
        </label>
        <label className="text-sm">
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className={field}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-primary px-3 py-2 text-sm text-white disabled:opacity-50"
        >
          Sign in
        </button>
      </form>
      <p className="mt-3 text-xs text-slate-600">
        Forgot your password? Ask whoever runs this Long Commons to reset it.
      </p>
      {hosted && (
        <p className="mt-3 text-sm">
          New here?{" "}
          <button type="button" className="text-primary underline" onClick={onApply}>
            Apply for an account for your lab
          </button>
          .
        </p>
      )}
    </div>
  );
}

/** Signing in, or applying, until the app knows who's using it. */
export function SignInPage({
  hosted,
  labsExist,
  onSignedIn,
}: {
  hosted: boolean;
  labsExist: boolean;
  onSignedIn: (me: Me) => void;
}) {
  const [applying, setApplying] = useState(false);
  const signIn = useMutation({
    mutationFn: (args: { email: string; password: string }) =>
      api.signIn(args.email, args.password),
    onSuccess: onSignedIn,
  });
  if (applying) {
    return <ApplyPage onBack={() => setApplying(false)} onApplied={onSignedIn} />;
  }
  return (
    <SignInForm
      hosted={hosted}
      labsExist={labsExist}
      busy={signIn.isPending}
      error={signIn.isError ? signIn.error.message : null}
      onSignIn={(email, password) => signIn.mutate({ email, password })}
      onApply={() => setApplying(true)}
    />
  );
}
