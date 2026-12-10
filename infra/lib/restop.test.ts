import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

interface Aws {
  getParameter: (input: unknown) => Promise<unknown>;
  stopDBInstance: (input: unknown) => Promise<unknown>;
}
const { restop } = createRequire(import.meta.url)("./restop.cjs") as {
  restop: (
    event: unknown,
    aws: Aws,
    settings: { parameter: string; database: string },
    log?: (line: string) => void,
  ) => Promise<void>;
};

/** What EventBridge hands on when RDS says the database has started. */
const started = {
  source: "aws.rds",
  "detail-type": "RDS DB Instance Event",
  detail: {
    EventID: "RDS-EVENT-0088",
    SourceIdentifier: "commons-staging",
    Message: "DB instance started",
  },
};
const settings = { parameter: "/commons-staging/asleep", database: "commons-staging" };

function awsWith(state: string | undefined) {
  const asked: [string, unknown][] = [];
  const aws: Aws = {
    getParameter: async (input) => {
      asked.push(["getParameter", input]);
      if (state === undefined) {
        throw Object.assign(new Error("not found"), { name: "ParameterNotFound" });
      }
      return { Parameter: { Value: state } };
    },
    stopDBInstance: async (input) => {
      asked.push(["stopDBInstance", input]);
      return {};
    },
  };
  return { aws, asked };
}

describe("stopping a sleeping database again", () => {
  it("stops the database when the stage is asleep, and says so", async () => {
    const { aws, asked } = awsWith("asleep");
    const logged: string[] = [];
    await restop(started, aws, settings, (line) => logged.push(line));
    expect(asked).toEqual([
      ["getParameter", { Name: "/commons-staging/asleep" }],
      ["stopDBInstance", { DBInstanceIdentifier: "commons-staging" }],
    ]);
    expect(logged).toEqual(["Stopped commons-staging again: it's asleep."]);
  });

  it.each(["waking", "awake", undefined])(
    "leaves it running when the stage is %s",
    async (state) => {
      const { aws, asked } = awsWith(state);
      await restop(started, aws, settings, () => {});
      expect(asked.map(([what]) => what)).toEqual(["getParameter"]);
    },
  );
});
