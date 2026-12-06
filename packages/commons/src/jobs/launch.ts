import type { Connection } from "@long-commons/db";
import type { Signoff } from "../admin/types.ts";
import { labPayer, loadHostPrices, modelsOf, payingRefusals } from "../paying/index.ts";
import { inLab } from "../place/database.ts";
import type { FrozenPlan } from "../plan/load.ts";
import { table } from "../plan/table.ts";
import { warnings } from "../plan/warnings.ts";
import { sealer, shownSecrets } from "../secrets/index.ts";
import { launchRefusal, newState } from "../worlds/runner.ts";

export type { Signoff };

/** What a lab with no grant for a plan's study is told, by the app and by the runs worker. */
export const noGrant = (study: string) =>
  `This plan's study is ${study}. Add your lab's Truman grant for ${study} on Your lab.`;

/** Why a launch is for a Truman plan only. */
export const fakePlatform = () =>
  "Launch runs a plan's human worlds on a real platform. This plan is for the fake platform: Simulate runs it.";

export const noContentModel =
  "This plan checks every resident line, and names no model for it. Give residents.contentCheck a model in the plan.";

const labRefusal = (lab: string, status: string | undefined) =>
  status === "pending"
    ? `${lab} is waiting for approval, so it can't launch.`
    : status === "suspended"
      ? `${lab} is suspended, so it can't launch.`
      : null;

/**
 * What an owner reads before launching a plan: the human worlds, the batches, the warnings, whose
 * key pays for each model, and the grant that will be used, with everything that would refuse the
 * launch. It pays nothing and posts nothing, and never holds a key's value.
 */
export async function launchSignoff(
  conn: Connection,
  lab: string,
  frozen: FrozenPlan,
  opts: { env: Record<string, string | undefined>; hosted: boolean; now: Date },
): Promise<Signoff> {
  const { env, hosted, now } = opts;
  const refusals: string[] = [];
  const { platform, study } = frozen.plan.community;
  if (platform === "fake") refusals.push(fakePlatform());
  const due = launchRefusal(frozen, now);
  if (due) refusals.push(due);

  const kept = (await shownSecrets(conn, lab)).find((each) => each.kind === `truman:${study}`);
  const grant = kept
    ? { study, url: kept.url ?? env.COMMONS_TRUMAN_URL ?? "", last4: kept.last4 }
    : null;
  if (!grant) refusals.push(noGrant(study));

  const asked = frozen.plan.residents.contentCheck;
  if (asked && frozen.contentPolicy && !asked.model) refusals.push(noContentModel);

  // No `onRefused`: that tells a running run's lab. A sign-off posts nothing.
  const payer = labPayer(conn, {
    lab,
    run: "sign-off",
    sealer: sealer(env),
    env,
    hosted,
    hostPrices: await loadHostPrices(env),
    now: () => now.getTime(),
  });
  refusals.push(...(await payingRefusals(frozen, payer)));
  const models: Signoff["models"] = [];
  for (const { role, ref } of modelsOf(frozen)) {
    const chosen = await payer.keyFor(ref, role);
    models.push({ role, name: ref.name, paidBy: "paidBy" in chosen ? chosen.paidBy : null });
  }

  const [row] = await inLab(
    conn,
    lab,
    (tx) => tx<{ status: string }[]>`select status from labs where slug = ${lab}`,
  );
  const unapproved = labRefusal(lab, row?.status);
  if (unapproved) refusals.push(unapproved);

  return {
    rows: table(frozen).filter((each) => each.mode === "human"),
    batches: newState(frozen, "human", now).batches.map(({ batch, opensAt }) => ({
      batch,
      opensAt,
    })),
    warnings: warnings(frozen),
    models,
    grant,
    refusals,
  };
}
