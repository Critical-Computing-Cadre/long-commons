import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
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

test.skipIf(!hasDocker)(
  "compose builds the Long Commons, migrates its database, and serves a run from it",
  async () => {
    compose("up", "-d", "--build", "--wait", "commons");
    const simulated = compose(
      "exec",
      "-T",
      "commons",
      "node",
      "packages/commons/src/cli.ts",
      "simulate",
      "examples/agent-share/plan.yaml",
      "--out",
      "demo-1",
    );
    expect(simulated).toContain("Run written to demo-1");
    const response = await fetch(`http://127.0.0.1:${PORT}/api/runs`);
    expect(response.status).toBe(200);
    const runs = (await response.json()) as { name: string }[];
    expect(runs.map((each) => each.name)).toEqual(["demo-1"]);
  },
  600_000,
);
