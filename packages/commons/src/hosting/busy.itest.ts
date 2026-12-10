import { type Connection, createDb } from "@long-commons/db";
import { createTestDatabase } from "@long-commons/db/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import { main } from "../cli.ts";
import { closePlaces } from "../place/open.ts";

// `hosting busy` from end to end, as sleep and a deploy run it: the command line, the app's login,
// and busy_jobs() in a real database.

let made: Awaited<ReturnType<typeof createTestDatabase>>;
let owner: Connection;

beforeAll(async () => {
  made = await createTestDatabase();
  owner = createDb(made.ownerUrl);
});
afterAll(async () => {
  await closePlaces();
  await owner.close();
  await made.destroy();
});

async function busy() {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(["hosting", "busy"], {
    out: (s) => out.push(s),
    err: (s) => err.push(s),
    env: { DATABASE_URL: made.url },
  });
  return { code, out, err };
}

test("hosting busy exits 0 with nothing going, and 10 with a launched run running", async () => {
  const idle = await busy();
  expect(idle).toEqual({ code: 0, out: ["Nothing is going."], err: [] });

  const [upload] = await owner.sql<{ id: string }[]>`
    insert into uploads (lab, name, by, checked) values ('lab-1', 'norms', 'Ada', '[]'::jsonb)
    returning id`;
  await owner.sql`insert into jobs (lab, upload, kind, path, run, by, state)
    values ('lab-1', ${upload?.id ?? ""}, 'launch', 'plan.yaml', 'alpha', 'Ada', 'running')`;
  const going = await busy();
  expect(going).toEqual({
    code: 10,
    out: ["Launched run alpha (lab-1) is running."],
    err: [],
  });
});
