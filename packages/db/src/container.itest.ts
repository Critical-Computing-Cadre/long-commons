import { execFileSync, spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { afterAll, expect, test } from "vitest";

/**
 * The container, as a lab would run it: compose builds the image, migrates the database, and
 * serves the admin app. Its own project name and ports, so it never touches a development
 * database. Skipped where there's no docker.
 */
const ROOT = join(import.meta.dirname, "../../..");
const PROJECT = "commons-container-test";
const PORT = "5291";
const env = {
  ...process.env,
  COMMONS_PORT: PORT,
  COMMONS_DB_PORT: "5435",
  POSTGRES_PASSWORD: "container-test",
  COMMONS_APP_PASSWORD: "container-test-app",
};
const hasDocker = spawnSync("docker", ["compose", "version"]).status === 0;

const compose = (...args: string[]) =>
  execFileSync("docker", ["compose", "-p", PROJECT, ...args], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

afterAll(() => {
  if (hasDocker) compose("down", "-v");
});

const cli = (...args: string[]) =>
  compose("exec", "-T", "commons", "node", "packages/commons/src/cli.ts", ...args);

test.skipIf(!hasDocker)(
  "compose builds the Long Commons, migrates its database, makes a lab, and serves its run to its owner once signed in",
  async () => {
    compose("up", "-d", "--build", "--wait", "commons", "worker");
    // A run from before there were labs, as a part 1 install has.
    const simulated = cli("simulate", "examples/agent-share/plan.yaml", "--out", "demo-1");
    expect(simulated).toContain("Run written to demo-1");
    // Making the lab moves it in, as the database's owner, as the self-hosting guide says.
    const made = compose(
      "exec",
      "-T",
      "-e",
      `DATABASE_OWNER_URL=postgres://commons:${env.POSTGRES_PASSWORD}@postgres:5432/commons`,
      "commons",
      "node",
      "packages/commons/src/cli.ts",
      "lab",
      "setup",
      "--slug",
      "test-lab",
      "--name",
      "Test lab",
      "--email",
      "t@example.org",
      "--person",
      "Tess",
      "--adopt-local",
    );
    expect(made).toContain("Moved 1 run from local into test-lab.");
    const password = /shown this once: (\S+)/.exec(made)?.[1] ?? "";
    const base = `http://127.0.0.1:${PORT}`;
    expect((await fetch(`${base}/api/labs/test-lab/runs`)).status).toBe(401);
    const signed = await fetch(`${base}/api/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "t@example.org", password }),
    });
    expect(signed.status).toBe(200);
    const cookie = (signed.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toMatch(/^commons_session=/);
    const me = (await (await fetch(`${base}/api/me`, { headers: { cookie } })).json()) as {
      labs: { slug: string }[];
    };
    expect(me.labs.map((each) => each.slug)).toEqual(["test-lab"]);
    const response = await fetch(`${base}/api/labs/test-lab/runs`, { headers: { cookie } });
    expect(response.status).toBe(200);
    const runs = (await response.json()) as { name: string }[];
    expect(runs.map((each) => each.name)).toEqual(["demo-1"]);

    // A plan folder uploaded in the app, simulated by the worker service (ADR 30).
    const folder = join(ROOT, "examples/norms-tipping");
    const names = (await readdir(folder, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)));
    const files = await Promise.all(
      names.map(async (path) => ({ path, text: await readFile(join(folder, path), "utf8") })),
    );
    const post = (path: string, body: unknown) =>
      fetch(`${base}/api/labs/test-lab${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify(body),
      });
    const uploaded = await post("/uploads", { name: "norms-tipping", files });
    expect(uploaded.status).toBe(200);
    const { id } = (await uploaded.json()) as { id: string };
    const asked = await post("/jobs", {
      upload: id,
      kind: "simulate",
      path: "plan.yaml",
      run: "norms-tipping-1",
    });
    expect(asked.status).toBe(200);
    const job = (await asked.json()) as { id: string };
    let state = "waiting";
    let reason: string | null = null;
    for (let tries = 0; tries < 120 && (state === "waiting" || state === "running"); tries++) {
      await new Promise((done) => setTimeout(done, 1000));
      const read = (await (
        await fetch(`${base}/api/labs/test-lab/jobs/${job.id}`, { headers: { cookie } })
      ).json()) as { state: string; reason: string | null };
      state = read.state;
      reason = read.reason;
    }
    expect([state, reason]).toEqual(["done", null]);
    const measures = (await (
      await fetch(`${base}/api/labs/test-lab/runs/norms-tipping-1/measures`, {
        headers: { cookie },
      })
    ).json()) as { name: string }[];
    expect(measures.map((each) => each.name)).toContain("participation");
  },
  600_000,
);
