import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, type Member } from "../api.ts";
import { useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";

const ROLES: Member["role"][] = ["owner", "editor", "viewer"];
const field = "mt-1 block rounded border border-slate-300 p-1";

/**
 * A lab's members, with a form to add someone. A new account's password is shown here once, to
 * pass on, and never again.
 */
export function MemberTable({
  members,
  added,
  error,
  busy,
  onAdd,
  onRole,
  onRemove,
}: {
  members: Member[];
  added: { email: string; password: string | null } | null;
  error: string | null;
  busy: boolean;
  onAdd: (member: { email: string; person: string; role: Member["role"] }) => void;
  onRole: (accountId: string, role: Member["role"]) => void;
  onRemove: (accountId: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [person, setPerson] = useState("");
  const [role, setRole] = useState<Member["role"]>("viewer");
  return (
    <>
      <table className="mb-6 w-full border-collapse rounded bg-white text-sm">
        <thead>
          <tr className="border-b text-left">
            <th className="p-2">Name</th>
            <th className="p-2">Email</th>
            <th className="p-2">Role</th>
            <th className="p-2" />
          </tr>
        </thead>
        <tbody>
          {members.map((member) => (
            <tr key={member.accountId} className="border-b">
              <td className="p-2">{member.name}</td>
              <td className="p-2">{member.email}</td>
              <td className="p-2">
                <select
                  aria-label={`Role of ${member.name}`}
                  value={member.role}
                  disabled={busy}
                  onChange={(event) =>
                    onRole(member.accountId, event.target.value as Member["role"])
                  }
                >
                  {ROLES.map((each) => (
                    <option key={each}>{each}</option>
                  ))}
                </select>
              </td>
              <td className="p-2">
                <button
                  type="button"
                  disabled={busy}
                  className="underline"
                  onClick={() => onRemove(member.accountId)}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && (
        <p role="alert" className="mb-4 text-sm text-red-700">
          {error}
        </p>
      )}
      {added && (
        <Notice>
          {added.password === null ? (
            <>{added.email} already had an account: their password is unchanged.</>
          ) : (
            <>
              {added.email}'s password, shown this once: <code>{added.password}</code>. Pass it on
              to them; they can't see it anywhere else.
            </>
          )}
        </Notice>
      )}
      <form
        aria-label="Add someone"
        className="mt-4 flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-white p-4 text-sm"
        onSubmit={(event) => {
          event.preventDefault();
          onAdd({ email, person, role });
        }}
      >
        <label>
          Their name
          <input
            required
            value={person}
            onChange={(event) => setPerson(event.target.value)}
            className={field}
          />
        </label>
        <label>
          Their email
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={field}
          />
        </label>
        <label>
          Role
          <select
            value={role}
            onChange={(event) => setRole(event.target.value as Member["role"])}
            className={field}
          >
            {ROLES.map((each) => (
              <option key={each}>{each}</option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={busy}
          className="rounded bg-primary px-3 py-1 text-white disabled:opacity-50"
        >
          Add
        </button>
      </form>
    </>
  );
}

/** Your lab: its members, for its owners. */
export function YourLabPage() {
  const { me, lab } = useSession();
  const client = useQueryClient();
  const [added, setAdded] = useState<{ email: string; password: string | null } | null>(null);
  const here = me.mode === "signed-in" ? me.labs.find((each) => each.slug === lab) : undefined;
  const members = useQuery({
    queryKey: ["members", lab],
    queryFn: api.members,
    enabled: here?.role === "owner",
  });
  const set = (list: Member[]) => client.setQueryData(["members", lab], list);
  const add = useMutation({
    mutationFn: api.addMember,
    onSuccess: (answer, asked) => {
      set(answer.members);
      setAdded({ email: asked.email, password: answer.password });
    },
  });
  const role = useMutation({
    mutationFn: (args: { accountId: string; role: Member["role"] }) =>
      api.setRole(args.accountId, args.role),
    onSuccess: set,
  });
  const remove = useMutation({ mutationFn: api.removeMember, onSuccess: set });
  if (here?.role !== "owner") return <Notice>Only a lab's owners manage its members.</Notice>;
  const failed = [add, role, remove].find((each) => each.isError)?.error;
  return (
    <>
      <Title about="Who's in this lab. Viewers read its runs; editors also decide on the review queue and change a run's switches; owners also manage who's in it.">
        Your lab: {here.name}
      </Title>
      {members.isError && <Notice>The members couldn't be read: {members.error.message}</Notice>}
      {members.data && (
        <MemberTable
          members={members.data}
          added={added}
          error={failed ? failed.message : null}
          busy={add.isPending || role.isPending || remove.isPending}
          onAdd={(member) => add.mutate(member)}
          onRole={(accountId, next) => role.mutate({ accountId, role: next })}
          onRemove={(accountId) => remove.mutate(accountId)}
        />
      )}
    </>
  );
}
