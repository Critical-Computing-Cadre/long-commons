import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Job = { if?: string; needs?: string | string[]; steps: { if?: string; run?: string }[] };
const workflow = parse(
  readFileSync(path.join(import.meta.dirname, "../../.github/workflows/deploy.yml"), "utf8"),
) as { jobs: Record<string, Job> };

describe("the deploy workflow", () => {
  it("deploys nothing until the repository variable COMMONS_DEPLOYS is on, in either job", () => {
    expect(Object.keys(workflow.jobs).sort()).toEqual(["production", "staging"]);
    for (const job of Object.values(workflow.jobs)) {
      expect(job.if).toBe("vars.COMMONS_DEPLOYS == 'on'");
    }
  });

  it("deploys production only after staging", () => {
    expect(workflow.jobs.production?.needs).toBe("staging");
  });

  it("runs cdk deploy in each job only on before-deploy's verdict deploy", () => {
    for (const job of Object.values(workflow.jobs)) {
      const deploys = job.steps.filter((step) => step.run?.includes("deploy -c stage="));
      expect(deploys).toHaveLength(1);
      expect(deploys[0]?.if).toBe("steps.before.outputs.verdict == 'deploy'");
    }
  });
});
