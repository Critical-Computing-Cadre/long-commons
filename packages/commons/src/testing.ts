import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CommonsClient, createCommonsClient, type World } from "@long-commons/contract";
import { commons, createFakePlatform, type FakePlatform } from "@long-commons/fake-platform";

/** For tests: the example line that ships with the repository. */
export const EXAMPLE = join(import.meta.dirname, "../../../examples/agent-share");
export const EXAMPLE_PLAN = join(EXAMPLE, "plan.yaml");

/** A copy of the example line that a test can break. */
export async function copyOfExample(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "commons-plan-"));
  await cp(EXAMPLE, dir, { recursive: true });
  return dir;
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
