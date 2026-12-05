import { cp, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import {
  type CommonsClient,
  createCommonsClient,
  type Fetch,
  type World,
} from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";

/** For tests: the example line that ships with the repository. */
export const EXAMPLE = join(import.meta.dirname, "../../../examples/agent-share");
export const EXAMPLE_PLAN = join(EXAMPLE, "plan.yaml");

/** The second example line, with a clause menu and steering. */
export const STEERING = join(import.meta.dirname, "../../../examples/steering");
export const STEERING_PLAN = join(STEERING, "plan.yaml");

/** The third example line: three arms, owners, paired worlds, and scheduled violations. */
export const WHO_STEERS = join(import.meta.dirname, "../../../examples/who-steers");
export const WHO_STEERS_PLAN = join(WHO_STEERS, "plan.yaml");

/** The norms tipping line: rule-following stand-ins and objector residents. */
export const NORMS = join(import.meta.dirname, "../../../examples/norms-tipping");
export const NORMS_PLAN = join(NORMS, "plan.yaml");

/** A copy of an example line that a test can break. */
export async function copyOfExample(from: string = EXAMPLE): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "commons-plan-"));
  await cp(from, dir, { recursive: true });
  return dir;
}

/** Every file under `dir`, as an upload sends them, under `top/` if given. */
export async function filesOf(
  dir: string,
  top?: string,
): Promise<{ path: string; text: string }[]> {
  const names = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
  return Promise.all(
    names.map(async (name) => ({
      path: top ? `${top}/${name}` : name,
      text: await readFile(join(dir, name), "utf8"),
    })),
  );
}

export async function edit(path: string, change: (text: string) => string): Promise<void> {
  await writeFile(path, change(await readFile(path, "utf8")));
}

/** For tests: a fake platform, a client with its grant, and one simulated world that is open. */
export async function fakeWorld(): Promise<{
  platform: FakePlatform;
  client: CommonsClient;
  grant: string;
  world: World;
}> {
  const start = new Date("2027-01-03T00:00:00Z");
  const platform = createFakePlatform({ start });
  const grant = platform.grantFor(commons.study);
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant,
    fetch: (request) => platform.app.fetch(request),
  });
  const world = await client.makeWorld({
    studyVersion: commons.version,
    arm: "few",
    size: 4,
    opensAt: "2027-01-04T00:00:00Z",
    arrivalsCloseAt: "2027-01-04T12:00:00Z",
    closesAt: "2027-01-07T00:00:00Z",
    simulated: true,
  });
  return { platform, client, grant, world };
}

/** For tests: a fresh fake platform and a client for the example line's study. */
export function fakeClient(wrap: (send: Fetch) => Fetch = (send) => send): {
  platform: FakePlatform;
  client: CommonsClient;
} {
  const platform = createFakePlatform({ start: new Date("2027-01-03T00:00:00Z") });
  const client = createCommonsClient({
    baseUrl: "http://fake.platform",
    grant: platform.grantFor(commons.study),
    fetch: wrap((request) => platform.app.fetch(request)),
  });
  return { platform, client };
}
