import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  api,
  type LabHosting,
  type LabSecret,
  type LabSecrets,
  type LabToken,
  type Member,
  type TokenRole,
} from "../api.ts";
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

/** What the host has paid of a lab's starter budget. Nothing is shown for a lab with no limit. */
export function StarterBudget({ hosting }: { hosting: LabHosting }) {
  if (hosting.starterBudgetUsd === null) return null;
  const dollars = (amount: number) => `$${Number(amount.toFixed(2))}`;
  return (
    <div className="mb-6 text-sm">
      <p>
        Starter budget: {dollars(hosting.usedUsd)} of {dollars(hosting.starterBudgetUsd)} used
      </p>
      <p>The starter budget is for trying a plan. For a study, add your own key below.</p>
    </div>
  );
}

const FIXED: { kind: string; label: string }[] = [
  { kind: "anthropic", label: "Anthropic key" },
  { kind: "openai", label: "OpenAI key" },
  { kind: "webhook", label: "Alert webhook" },
];
const GRANT = "grant";

const labelOf = (kind: string) =>
  FIXED.find((each) => each.kind === kind)?.label ??
  (kind.startsWith("truman:") ? `Truman 3 grant: ${kind.slice(7)}` : kind);

/**
 * A lab's keys, Truman 3 grants and alert webhook: each shown as set or not. Owners also see the
 * last four characters of one, who set it and when, and get the form to set or clear one. A value
 * is never shown, not even to them.
 */
export function SecretsPanel({
  data,
  owner,
  error,
  busy,
  onSet,
  onClear,
}: {
  data: LabSecrets;
  owner: boolean;
  error: string | null;
  busy: boolean;
  onSet: (kind: string, body: { value: string; url?: string }) => void;
  onClear: (kind: string) => void;
}) {
  const [which, setWhich] = useState("anthropic");
  const [study, setStudy] = useState("");
  const [value, setValue] = useState("");
  const [url, setUrl] = useState("");
  const kept = new Map<string, LabSecret>(data.secrets.map((each) => [each.kind, each]));
  const rows = [
    ...FIXED.map((each) => each.kind),
    ...data.secrets.map((each) => each.kind).filter((kind) => kind.startsWith("truman:")),
  ];
  const kind = which === GRANT ? `truman:${study.trim()}` : which;
  const wantsAddress = which === GRANT;
  return (
    <section aria-label="Keys and grants" className="mb-8">
      <h2 className="mb-2 text-lg font-semibold">Keys, grants and webhook</h2>
      {!data.canKeep && (
        <Notice>The server needs COMMONS_SECRET_KEY to keep keys. Ask whoever runs it.</Notice>
      )}
      <table className="mb-4 w-full border-collapse rounded bg-white text-sm">
        <tbody>
          {rows.map((each) => {
            const found = kept.get(each);
            return (
              <tr key={each} className="border-b">
                <td className="p-2">{labelOf(each)}</td>
                <td className="p-2">{found ? "Set" : "Not set"}</td>
                <td className="p-2">
                  {owner && found?.last4 !== undefined && (
                    <>
                      ends {found.last4}
                      {found.url ? `, at ${found.url}` : ""}, set by {found.setBy} on{" "}
                      {found.setAt?.slice(0, 10)}
                    </>
                  )}
                </td>
                <td className="p-2">
                  {owner && found && (
                    <button
                      type="button"
                      disabled={busy}
                      className="underline"
                      onClick={() => onClear(each)}
                    >
                      Clear
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {owner && (
        <>
          {error && (
            <p role="alert" className="mb-4 text-sm text-red-700">
              {error}
            </p>
          )}
          <form
            aria-label="Set a key"
            className="flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-white p-4 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              onSet(kind, { value, ...(url.trim() ? { url: url.trim() } : {}) });
              setValue("");
            }}
          >
            <label>
              Which
              <select
                value={which}
                onChange={(event) => setWhich(event.target.value)}
                className={field}
              >
                {FIXED.map((each) => (
                  <option key={each.kind} value={each.kind}>
                    {each.label}
                  </option>
                ))}
                <option value={GRANT}>Truman 3 grant</option>
              </select>
            </label>
            {which === GRANT && (
              <label>
                Study
                <input
                  required
                  value={study}
                  onChange={(event) => setStudy(event.target.value)}
                  className={field}
                />
              </label>
            )}
            <label>
              {which === "webhook" ? "Address" : "Value"}
              <input
                type="password"
                autoComplete="off"
                required
                value={value}
                onChange={(event) => setValue(event.target.value)}
                className={field}
              />
            </label>
            {wantsAddress && (
              <label>
                Server address
                <input
                  type="url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  className={field}
                />
              </label>
            )}
            <button
              type="submit"
              disabled={busy || !data.canKeep}
              className="rounded bg-primary px-3 py-1 text-white disabled:opacity-50"
            >
              Save
            </button>
          </form>
        </>
      )}
    </section>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TOKEN_ROLES: TokenRole[] = ["viewer", "editor", "owner"];

/** "9 Dec", in UTC, so every reader sees the same day. */
const dayOf = (iso: string) => {
  const date = new Date(iso);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
};

/** "2 min ago", "3 h ago", "4 days ago". */
function agoOf(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return `${Math.round(minutes / (60 * 24))} days ago`;
}

/** Puts text on the clipboard. False when there is no clipboard (plain http) or it refuses. */
export async function copyText(
  text: string,
  clipboard: { writeText(text: string): Promise<void> } | undefined,
): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A lab's tokens, for programs. Anyone in the lab sees them; owners also make and revoke. A new
 * token's value is shown here once, from `made`, and `onDone` clears it. A token's value is never
 * in the list.
 */
export function TokensPanel({
  tokens,
  owner,
  made,
  busy,
  error,
  now = new Date(),
  onMake,
  onRevoke,
  onDone,
}: {
  tokens: LabToken[];
  owner: boolean;
  made: { name: string; value: string } | null;
  busy: boolean;
  error: string | null;
  now?: Date;
  onMake: (body: { name: string; role: TokenRole }) => void;
  onRevoke: (id: string) => void;
  onDone: () => void;
}) {
  const [making, setMaking] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<TokenRole>("viewer");
  const [asking, setAsking] = useState<string | null>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  return (
    <section aria-label="Tokens" className="mb-8">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Tokens</h2>
        {owner && !making && !made && (
          <button
            type="button"
            className="rounded bg-primary px-3 py-1 text-sm text-white"
            onClick={() => setMaking(true)}
          >
            Make a token
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="mb-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {made && (
        <div role="status" className="mb-4 rounded border border-slate-200 bg-white p-4 text-sm">
          <p className="mb-1">
            Token for {made.name}. Copy it now and keep it somewhere safe. This won't be shown
            again.
          </p>
          <code className="block select-all break-all rounded bg-slate-100 p-2">{made.value}</code>
          <div className="mt-2 flex gap-3">
            <button
              type="button"
              className="underline"
              onClick={() => {
                void copyText(made.value, navigator.clipboard).then((did) =>
                  setCopied(did ? "yes" : "failed"),
                );
              }}
            >
              {copied === "yes" ? "Copied" : "Copy"}
            </button>
            {copied === "failed" && (
              <span role="alert" className="text-red-700">
                Couldn't copy. Select the token above and copy it by hand.
              </span>
            )}
            <button
              type="button"
              className="underline"
              onClick={() => {
                setCopied(null);
                onDone();
              }}
            >
              Done
            </button>
          </div>
        </div>
      )}
      {owner && making && !made && (
        <form
          aria-label="Make a token"
          className="mb-4 flex flex-wrap items-end gap-2 rounded border border-slate-200 bg-white p-4 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            onMake({ name: name.trim(), role });
            setName("");
            setMaking(false);
          }}
        >
          <label>
            Name
            <input
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={field}
            />
          </label>
          <label>
            Role
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as TokenRole)}
              className={field}
            >
              {TOKEN_ROLES.map((each) => (
                <option key={each} value={each}>
                  {each}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded bg-primary px-3 py-1 text-white disabled:opacity-50"
          >
            Make
          </button>
          <button type="button" className="underline" onClick={() => setMaking(false)}>
            Cancel
          </button>
        </form>
      )}
      {tokens.length === 0 ? (
        <p className="text-sm text-slate-600">No tokens yet.</p>
      ) : (
        <table className="w-full border-collapse rounded bg-white text-sm">
          <tbody>
            {tokens.map((each) => (
              <tr key={each.id} className="border-b">
                <td className="p-2">{each.name}</td>
                <td className="p-2">{each.role}</td>
                <td className="p-2">
                  made by {each.madeBy}, {dayOf(each.madeAt)}
                </td>
                <td className="p-2">
                  {each.revokedAt
                    ? `revoked by ${each.revokedBy}, ${dayOf(each.revokedAt)}`
                    : each.lastUsedAt
                      ? `last used ${agoOf(each.lastUsedAt, now)}`
                      : "never used"}
                </td>
                <td className="p-2">
                  {owner &&
                    !each.revokedAt &&
                    (asking === each.id ? (
                      <>
                        Revoke {each.name}?{" "}
                        <button
                          type="button"
                          disabled={busy}
                          className="underline"
                          onClick={() => {
                            setAsking(null);
                            onRevoke(each.id);
                          }}
                        >
                          Yes, revoke it
                        </button>{" "}
                        <button type="button" className="underline" onClick={() => setAsking(null)}>
                          Keep it
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="underline"
                        onClick={() => setAsking(each.id)}
                      >
                        Revoke
                      </button>
                    ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Your lab: its keys and grants, and for its owners its members. */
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
  const hosting = useQuery({ queryKey: ["hosting", lab], queryFn: api.hosting, enabled: !!here });
  const secrets = useQuery({ queryKey: ["secrets", lab], queryFn: api.secrets, enabled: !!here });
  const keep = (list: LabSecrets) => client.setQueryData(["secrets", lab], list);
  const setKey = useMutation({
    mutationFn: (args: { kind: string; body: { value: string; url?: string } }) =>
      api.setSecret(args.kind, args.body),
    onSuccess: keep,
  });
  const clearKey = useMutation({ mutationFn: api.clearSecret, onSuccess: keep });
  const tokens = useQuery({ queryKey: ["tokens", lab], queryFn: api.tokens, enabled: !!here });
  // The value of a token just made is held here and nowhere else: not in the query cache, and not
  // in the mutation's result, which the cache would keep.
  const [made, setMade] = useState<{ name: string; value: string } | null>(null);
  const makeToken = useMutation({
    mutationFn: async (body: { name: string; role: TokenRole }) => {
      const answer = await api.makeToken(body);
      setMade({ name: body.name, value: answer.value });
      return answer.token;
    },
    onSuccess: (token) =>
      client.setQueryData<LabToken[]>(["tokens", lab], (list) => [token, ...(list ?? [])]),
  });
  const revokeToken = useMutation({
    mutationFn: api.revokeToken,
    onSuccess: (token) =>
      client.setQueryData<LabToken[]>(["tokens", lab], (list) =>
        (list ?? []).map((each) => (each.id === token.id ? token : each)),
      ),
  });
  if (!here) return <Notice>Pick a lab to see it.</Notice>;
  const owner = here.role === "owner";
  const failed = [add, role, remove].find((each) => each.isError)?.error;
  const keyFailed = [setKey, clearKey].find((each) => each.isError)?.error;
  return (
    <>
      <Title about="Who's in this lab, and the keys it uses. Viewers read its runs; editors also decide on the review queue and change a run's switches; owners also manage who's in it and its keys.">
        Your lab: {here.name}
      </Title>
      {hosting.data && <StarterBudget hosting={hosting.data} />}
      {secrets.isError && <Notice>The keys couldn't be read: {secrets.error.message}</Notice>}
      {secrets.data && (
        <SecretsPanel
          data={secrets.data}
          owner={owner}
          error={keyFailed ? keyFailed.message : null}
          busy={setKey.isPending || clearKey.isPending}
          onSet={(kind, body) => setKey.mutate({ kind, body })}
          onClear={(kind) => clearKey.mutate(kind)}
        />
      )}
      {tokens.isError && <Notice>The tokens couldn't be read: {tokens.error.message}</Notice>}
      {tokens.data && (
        <TokensPanel
          tokens={tokens.data}
          owner={owner}
          made={made}
          error={[makeToken, revokeToken].find((each) => each.isError)?.error?.message ?? null}
          busy={makeToken.isPending || revokeToken.isPending}
          onMake={(body) => makeToken.mutate(body)}
          onRevoke={(id) => revokeToken.mutate(id)}
          onDone={() => setMade(null)}
        />
      )}
      {!owner && <Notice>Only a lab's owners manage its members.</Notice>}
      {owner && members.isError && (
        <Notice>The members couldn't be read: {members.error.message}</Notice>
      )}
      {owner && members.data && (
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
