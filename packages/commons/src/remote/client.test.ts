import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Io, runCommand } from "../cli.ts";
import { RemoteLost, RemoteRefused, serviceClient } from "./client.ts";
import { remote } from "./commands.ts";

const TOKEN = "lct_secret-value-never-printed";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "remote-"));
  await writeFile(join(root, "plan.yaml"), "line: x\n");
  await writeFile(join(root, "sweep.yaml"), "plan: plan.yaml\n");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Answer = { status: number; body: unknown } | "lost";

/**
 * A service that answers each request with the next answer queued for its method and path, or the
 * last one again. "lost" is a connection that never answers.
 */
function service(routes: Record<string, Answer[]>) {
  const calls: { method: string; url: string; auth: string | null; body: string }[] = [];
  const slept: number[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    env: { COMMONS_TOKEN: TOKEN },
    sleep: async (ms) => {
      slept.push(ms);
    },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const key = `${request.method} ${url.pathname}`;
      calls.push({
        method: request.method,
        url: request.url,
        auth: request.headers.get("authorization"),
        body: await request.text(),
      });
      const queue = routes[key];
      if (!queue) return Response.json({ error: "Not found." }, { status: 404 });
      const answer = queue.length > 1 ? (queue.shift() as Answer) : (queue[0] as Answer);
      if (answer === "lost") throw new TypeError("fetch failed");
      return Response.json(answer.body, { status: answer.status });
    },
  };
  return { io, calls, slept, out, err };
}

const ok = (body: unknown): Answer => ({ status: 200, body });
const WHO = ok({ lab: { slug: "a", name: "Lab A" }, name: "Drew's model", role: "editor" });
const UPLOADED = ok({
  id: "u1",
  name: "remote",
  checked: [
    { path: "plan.yaml", kind: "plan", problems: [], warnings: [] },
    { path: "sweep.yaml", kind: "sweep", problems: [], warnings: [] },
  ],
});
const job = (state: string, extra: Record<string, unknown> = {}) =>
  ok({ id: "j1", kind: "sweep", state, reason: null, run: null, log: "", ...extra });

describe("serviceClient", () => {
  it("--to refuses plain http except localhost", async () => {
    const { io } = service({ "GET /api/token": [WHO] });
    expect(() => serviceClient("http://lc.example.org", io)).toThrow(
      "--to must be https, except for localhost.",
    );
    expect(() => serviceClient("ftp://lc.example.org", io)).toThrow(
      "--to must be https, except for localhost.",
    );
    for (const to of [
      "https://lc.example.org",
      "http://localhost:5190",
      "http://127.0.0.1:5190",
      "http://[::1]:5190",
    ]) {
      expect(() => serviceClient(to, io)).not.toThrow();
    }
  });

  it("no COMMONS_TOKEN says where to get one", async () => {
    const { io, out, err } = service({});
    io.env = {};
    expect(() => serviceClient("https://lc.example.org", io)).toThrow(
      "Set COMMONS_TOKEN to a token from Your lab.",
    );
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org" },
      io,
    );
    expect(code).toBe(1);
    expect(err).toEqual(["Set COMMONS_TOKEN to a token from Your lab."]);
    expect(out).toEqual([]);
  });

  it("a trailing slash on --to makes no double slash", async () => {
    const { io, calls, out } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "POST /api/labs/a/jobs": [job("waiting")],
    });
    const client = serviceClient("https://lc.example.org/", io);
    await client.whoAmI();
    expect(calls[0]?.url).toBe("https://lc.example.org/api/token");
    expect(calls[0]?.auth).toBe(`Bearer ${TOKEN}`);
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org//" },
      io,
    );
    expect(code).toBe(0);
    for (const call of calls) expect(call.url).not.toMatch(/[^:]\/\//);
    expect(out).toContain("https://lc.example.org/jobs/j1");
  });

  it("a GET is retried on a 503 and a lost connection, a POST never", async () => {
    const down = { status: 503, body: { error: "Down for a moment." } };
    const { io, calls, slept } = service({
      "GET /api/token": [down, "lost", down, WHO],
      "POST /api/labs/a/uploads": [down],
    });
    const client = serviceClient("https://lc.example.org", io);
    expect(await client.whoAmI()).toMatchObject({ lab: { slug: "a" } });
    expect(calls.length).toBe(4);
    expect(slept).toEqual([1000, 2000, 4000]);

    await expect(client.upload({ name: "x", files: [] })).rejects.toThrow(RemoteLost);
    expect(calls.filter((call) => call.method === "POST").length).toBe(1);
    expect(slept).toEqual([1000, 2000, 4000]);

    // Three retries and no more: the fourth failure is the last.
    const always = service({ "GET /api/token": ["lost"] });
    await expect(serviceClient("https://lc.example.org", always.io).whoAmI()).rejects.toThrow(
      RemoteLost,
    );
    expect(always.calls.length).toBe(4);
  });

  it("a 4xx throws RemoteRefused with the service's line, and is never retried", async () => {
    const { io, calls } = service({
      "GET /api/token": [{ status: 401, body: { error: "This token isn't valid." } }],
    });
    const client = serviceClient("https://lc.example.org", io);
    const refused = client.whoAmI();
    await expect(refused).rejects.toThrow(RemoteRefused);
    await expect(client.whoAmI()).rejects.toThrow("This token isn't valid.");
    expect(calls.length).toBe(2);
  });
});

describe("remote", () => {
  it('a revoked token mid-wait says "This token isn\'t valid." and exits 1', async () => {
    const { io, err } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "POST /api/labs/a/jobs": [job("waiting")],
      "GET /api/labs/a/jobs/j1": [
        job("running"),
        { status: 401, body: { error: "This token isn't valid." } },
      ],
    });
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org", wait: true },
      io,
    );
    expect(code).toBe(1);
    expect(err.at(-1)).toBe("This token isn't valid.");
  });

  it("losing the service mid-wait gives the job's id and page, not a failure", async () => {
    const { io, err, out, slept } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "POST /api/labs/a/jobs": [job("waiting")],
      "GET /api/labs/a/jobs/j1": [job("running", { log: "one\ntwo" }), "lost"],
    });
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org", wait: true },
      io,
    );
    expect(code).toBe(1);
    expect(err).toContain("one");
    expect(err).toContain("two");
    expect(err.at(-1)).toBe(
      "Lost the service while waiting. The job is j1: https://lc.example.org/jobs/j1",
    );
    expect([...out, ...err].join("\n")).not.toMatch(/failed/);
    // A poll every 5 s, then the retries' waits.
    expect(slept).toEqual([5000, 5000, 1000, 2000, 4000]);
  });

  it("--wait prints each log line once, and exits 1 with the reason on a failed job", async () => {
    const { io, err } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "POST /api/labs/a/jobs": [job("waiting")],
      "GET /api/labs/a/jobs/j1": [
        job("running", { log: "one" }),
        job("running", { log: "one\ntwo" }),
        job("failed", { log: "one\ntwo\nthree", reason: "It broke." }),
      ],
    });
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org", wait: true },
      io,
    );
    expect(code).toBe(1);
    expect(err.filter((line) => ["one", "two", "three"].includes(line))).toEqual([
      "one",
      "two",
      "three",
    ]);
    expect(err.at(-1)).toBe("The job failed: It broke.");
  });

  it("a plan's problems are printed, and nothing is asked for", async () => {
    const { io, err, calls } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [
        ok({
          id: "u1",
          name: "remote",
          checked: [
            { path: "plan.yaml", kind: "plan", problems: ["seed is missing"], warnings: [] },
          ],
        }),
      ],
    });
    const code = await remote(
      "simulate",
      join(root, "plan.yaml"),
      { to: "https://lc.example.org", out: "x-1" },
      io,
    );
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/plan\.yaml: seed is missing/);
    expect(calls.some((call) => call.url.endsWith("/jobs"))).toBe(false);
  });

  it("a plan that isn't there is said plainly, before anything is sent", async () => {
    const { io, err, calls } = service({ "GET /api/token": [WHO] });
    const missing = join(root, "nothing", "plan.yaml");
    const code = await remote("sweep", missing, { to: "https://lc.example.org" }, io);
    expect(code).toBe(1);
    expect(err).toEqual([`There's no file at ${missing}.`]);
    expect(calls).toEqual([]);
  });

  it("sweep --out refuses a folder that's there before uploading", async () => {
    const { io, err, calls } = service({ "GET /api/token": [WHO] });
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org", out: root },
      io,
    );
    expect(code).toBe(1);
    expect(err.join("\n")).toMatch(/is there already/);
    expect(calls.some((call) => call.url.endsWith("/uploads"))).toBe(false);
  });

  it("launch --yes asks for the launch, prints the run's page, and doesn't wait", async () => {
    const { io, out, calls, slept } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "GET /api/labs/a/uploads/u1/launch": [
        ok({ refusals: [], rows: [], batches: [], models: [], grant: null, warnings: [] }),
      ],
      "POST /api/labs/a/jobs": [job("waiting", { kind: "launch", run: "pilot-1" })],
    });
    const code = await remote(
      "launch",
      join(root, "plan.yaml"),
      { to: "https://lc.example.org", out: "pilot-1", yes: true, wait: true },
      io,
    );
    expect(code).toBe(0);
    expect(JSON.parse(calls.find((call) => call.url.endsWith("/jobs"))?.body ?? "")).toEqual({
      upload: "u1",
      kind: "launch",
      path: "plan.yaml",
      run: "pilot-1",
    });
    expect(out).toContain("https://lc.example.org/jobs/j1");
    expect(out.join("\n")).toContain("https://lc.example.org/runs/pilot-1");
    expect(slept).toEqual([]);
    expect(calls.some((call) => call.url.includes("/jobs/j1"))).toBe(false);
  });

  const SIGNOFF = (refusals: string[]) =>
    ok({
      refusals,
      rows: [],
      batches: [{ batch: 1, opensAt: "2027-01-01T00:00:00Z" }],
      models: [],
      grant: null,
      warnings: ["the pay is low"],
    });

  it("launch --yes prints the sign-off before it asks", async () => {
    const { io, out, calls } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "GET /api/labs/a/uploads/u1/launch": [SIGNOFF([])],
      "POST /api/labs/a/jobs": [job("waiting", { kind: "launch", run: "pilot-1" })],
    });
    const code = await remote(
      "launch",
      join(root, "plan.yaml"),
      { to: "https://lc.example.org", out: "pilot-1", yes: true },
      io,
    );
    expect(code).toBe(0);
    const said = out.join("\n");
    expect(said).toContain("warning: the pay is low");
    expect(said).toContain("Batch 1 opens at");
    expect(said.indexOf("warning: the pay is low")).toBeLessThan(said.indexOf("Asked for launch"));
    expect(calls.some((call) => call.url.endsWith("/jobs"))).toBe(true);
  });

  it("launch --yes stops on a refusal and asks for nothing", async () => {
    const { io, out, calls } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "GET /api/labs/a/uploads/u1/launch": [SIGNOFF(["No key pays."])],
    });
    const code = await remote(
      "launch",
      join(root, "plan.yaml"),
      { to: "https://lc.example.org", out: "pilot-1", yes: true },
      io,
    );
    expect(code).toBe(1);
    expect(out.join("\n")).toContain("No key pays.");
    expect(calls.some((call) => call.url.endsWith("/jobs"))).toBe(false);
  });

  it("launch --yes --json has the sign-off in the one object", async () => {
    const { io, out } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "GET /api/labs/a/uploads/u1/launch": [SIGNOFF([])],
      "POST /api/labs/a/jobs": [job("waiting", { kind: "launch", run: "pilot-1" })],
    });
    const code = await remote(
      "launch",
      join(root, "plan.yaml"),
      { to: "https://lc.example.org", out: "pilot-1", yes: true, json: true },
      io,
    );
    expect(code).toBe(0);
    expect(out.length).toBe(1);
    expect(JSON.parse(out[0] ?? "")).toMatchObject({
      job: "j1",
      signoff: { warnings: ["the pay is low"] },
    });
  });

  it("--json prints one object and nothing else on stdout", async () => {
    const { io, out, err } = service({
      "GET /api/token": [WHO],
      "POST /api/labs/a/uploads": [UPLOADED],
      "POST /api/labs/a/jobs": [job("waiting")],
      "GET /api/labs/a/jobs/j1": [job("running", { log: "one" }), job("done", { log: "one" })],
    });
    const code = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org", wait: true, json: true },
      io,
    );
    expect(code).toBe(0);
    expect(out.length).toBe(1);
    expect(JSON.parse(out[0] ?? "")).toEqual({
      upload: "u1",
      job: "j1",
      state: "done",
      reason: null,
      page: "https://lc.example.org/jobs/j1",
    });
    expect(err).toContain("one");
    expect([...out, ...err].join("\n")).not.toContain(TOKEN);

    // A refusal is { error } on stdout, and exit 1.
    const refused = service({
      "GET /api/token": [{ status: 401, body: { error: "This token isn't valid." } }],
    });
    const again = await remote(
      "sweep",
      join(root, "sweep.yaml"),
      { to: "https://lc.example.org", json: true },
      refused.io,
    );
    expect(again).toBe(1);
    expect(refused.out.map((line) => JSON.parse(line))).toEqual([
      { error: "This token isn't valid." },
    ]);
  });

  it("--to --json gives the command line's own refusals as { error } on stdout", async () => {
    const plan = join(root, "plan.yaml");
    const sweep = join(root, "sweep.yaml");
    const cases: [string[], string][] = [
      [
        ["simulate", plan, "--to", "https://lc.example.org", "--minds", "script", "--json"],
        "--minds isn't used with --to.",
      ],
      [
        ["table", plan, "--to", "https://lc.example.org", "--json"],
        "--to is for simulate, sweep and launch.",
      ],
      [["sweep", sweep, "--to=https://lc.example.org", "--json", "--nonsense"], "--nonsense"],
    ];
    for (const [args, line] of cases) {
      const { io, out, err } = service({});
      expect(await runCommand(args, io)).toBe(1);
      expect(err).toEqual([]);
      expect(out.length).toBe(1);
      const said = JSON.parse(out[0] ?? "") as { error: string };
      expect(said.error).toContain(line);
    }
  });
});
