import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CommonsStack } from "./commons-stack.ts";
import {
  DATABASE_CONNECTION_LIMITS,
  mostDatabaseConnections,
  STAGES,
  type Stage,
} from "./stages.ts";

const staging = STAGES.staging;
const production = STAGES.production;

/** A subnet's ID in AWS's own shape, 17 hex digits: `a` for public subnets, `b` for private. */
const subnetId = (kind: "public" | "private", index: number) =>
  `subnet-00000000000000${kind === "public" ? "a" : "b"}0${index + 1}`;
const PUBLIC = [subnetId("public", 0), subnetId("public", 1)];
const PRIVATE = [subnetId("private", 0), subnetId("private", 1)];

/**
 * What `cdk synth` would have found for Truman's network, and committed to cdk.context.json: two
 * zones, each with a public subnet and an isolated one. The key is the one CDK makes for the lookup.
 */
function networkContext(stage: Stage): Record<string, unknown> {
  const key = `vpc-provider:account=${stage.account}:filter.tag:Name=truman3-${stage.name}/Network:region=${stage.region}:returnAsymmetricSubnets=true`;
  const subnets = (kind: "public" | "private") =>
    stage.availabilityZones.map((zone, index) => ({
      subnetId: subnetId(kind, index),
      cidr: `10.0.${kind === "public" ? index : index + 2}.0/24`,
      availabilityZone: zone,
      routeTableId: `rtb-${kind}-${index + 1}`,
    }));
  return {
    [key]: {
      vpcId: "vpc-0000000000000000a",
      vpcCidrBlock: "10.0.0.0/16",
      ownerAccountId: stage.account,
      availabilityZones: [],
      subnetGroups: [
        { name: "public", type: "Public", subnets: subnets("public") },
        { name: "private", type: "Isolated", subnets: subnets("private") },
      ],
    },
  };
}

let work: string;
let imageDirectory: string;
const build = (stage: Stage) =>
  Template.fromStack(
    new CommonsStack(new App({ context: networkContext(stage) }), `commons-${stage.name}`, {
      env: { account: stage.account, region: stage.region },
      stage,
      imageDirectory,
    }),
  );

const templates = {} as Record<"staging" | "production", Template>;

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "commons-infra-"));
  imageDirectory = path.join(work, "image");
  mkdirSync(imageDirectory);
  writeFileSync(path.join(imageDirectory, "Dockerfile"), "FROM scratch\n");
  templates.staging = build(staging);
  templates.production = build(production);
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

/** A resource as the template has it. CDK types its properties loosely, so tests can reach in. */
type Loose = ReturnType<Template["findResources"]>[string][string];
type Resource = {
  Properties: Record<string, Loose>;
  DependsOn?: string[];
  DeletionPolicy?: string;
};
const resources = (from: Template, type: string) =>
  Object.entries(from.findResources(type)) as [string, Resource][];
const one = (from: Template, type: string) => {
  const found = resources(from, type);
  expect(found).toHaveLength(1);
  return found[0] as [string, Resource];
};

interface Container {
  Name: string;
  Command: string[];
  EntryPoint: string[];
  Environment?: { Name: string; Value: unknown }[];
  Secrets?: { Name: string; ValueFrom: unknown }[];
  StopTimeout?: number;
  LogConfiguration: { Options: Record<string, unknown> };
}
/** Each task definition's one container, by the task's family. */
const tasks = (from: Template) =>
  Object.fromEntries(
    resources(from, "AWS::ECS::TaskDefinition").map(([, task]) => [
      task.Properties.Family as string,
      { task: task.Properties, container: task.Properties.ContainerDefinitions[0] as Container },
    ]),
  );
const settings = (container: Container) =>
  Object.fromEntries((container.Environment ?? []).map(({ Name, Value }) => [Name, Value]));
const secretNames = (container: Container) => (container.Secrets ?? []).map(({ Name }) => Name);
const services = (from: Template) =>
  Object.fromEntries(
    resources(from, "AWS::ECS::Service").map(([id, service]) => [
      service.Properties.ServiceName as string,
      { id, ...service },
    ]),
  );

describe.each(["staging", "production"] as const)("the %s stack", (name) => {
  const stage = STAGES[name];
  const prefix = `commons-${name}`;
  const template = () => templates[name];
  const ofStage = (family: string) => {
    const found = tasks(template())[`${prefix}-${family}`];
    if (!found) throw new Error(`No task definition ${prefix}-${family}`);
    return found;
  };

  describe("the network", () => {
    it("uses Truman's network, found by its name, and makes none of its own", () => {
      expect(resources(template(), "AWS::EC2::VPC")).toHaveLength(0);
      expect(resources(template(), "AWS::EC2::Subnet")).toHaveLength(0);
    });

    it("puts the database in the private subnets", () => {
      template().hasResourceProperties("AWS::RDS::DBSubnetGroup", {
        SubnetIds: PRIVATE,
      });
    });

    it("puts every service in the public subnets, with public addresses", () => {
      for (const service of Object.values(services(template()))) {
        expect(service.Properties.NetworkConfiguration.AwsvpcConfiguration).toMatchObject({
          AssignPublicIp: "ENABLED",
          Subnets: PUBLIC,
        });
      }
    });
  });

  describe("the database", () => {
    it(`is a private, encrypted Postgres 18 in one zone, on ${name}'s size`, () => {
      const [, database] = one(template(), "AWS::RDS::DBInstance");
      expect(database.Properties).toMatchObject({
        DBInstanceIdentifier: prefix,
        Engine: "postgres",
        DBInstanceClass: name === "production" ? "db.t4g.small" : "db.t4g.micro",
        StorageEncrypted: true,
        MultiAZ: false,
        PubliclyAccessible: false,
        BackupRetentionPeriod: stage.backupDays,
        DeletionProtection: name === "production",
      });
      expect(database.Properties.EngineVersion).toMatch(/^18/);
    });

    it(name === "production" ? "is kept if the stack is removed" : "leaves a snapshot", () => {
      const [, database] = one(template(), "AWS::RDS::DBInstance");
      expect(database.DeletionPolicy).toBe(name === "production" ? "Retain" : "Snapshot");
    });

    it("lets in 5432 only from the tasks' firewall", () => {
      const [, database] = one(template(), "AWS::RDS::DBInstance");
      const databaseGroup = database.Properties.VPCSecurityGroups[0]["Fn::GetAtt"][0];
      const into = resources(template(), "AWS::EC2::SecurityGroupIngress")
        .map(([, rule]) => rule.Properties)
        .filter((rule) => rule.GroupId["Fn::GetAtt"]?.[0] === databaseGroup);
      expect(into).toEqual([
        expect.objectContaining({
          FromPort: 5432,
          ToPort: 5432,
          SourceSecurityGroupId: {
            "Fn::GetAtt": [expect.stringMatching(/^TasksFirewall/), "GroupId"],
          },
        }),
      ]);
      const [, group] = resources(template(), "AWS::EC2::SecurityGroup").find(
        ([id]) => id === databaseGroup,
      ) as [string, Resource];
      expect(group.Properties.SecurityGroupIngress).toBeUndefined();
    });
  });

  describe("the secrets", () => {
    it("makes the app's password and the secret key", () => {
      const named = resources(template(), "AWS::SecretsManager::Secret").map(
        ([, secret]) => secret.Properties.Name,
      );
      expect(named).toEqual(
        expect.arrayContaining([`${prefix}/database-app-password`, `${prefix}/commons-secret-key`]),
      );
      // The host's key is made by hand, never here.
      expect(named).not.toContain(`${prefix}/anthropic-api-key`);
    });
  });

  describe("the cluster", () => {
    it(`has three services on ARM64 Fargate, one task each, in ${prefix}`, () => {
      template().hasResourceProperties("AWS::ECS::Cluster", { ClusterName: prefix });
      const found = services(template());
      expect(Object.keys(found).sort()).toEqual([
        `${prefix}-app`,
        `${prefix}-runs`,
        `${prefix}-worker`,
      ]);
      for (const service of Object.values(found)) {
        expect(service.Properties).toMatchObject({ DesiredCount: 1, LaunchType: "FARGATE" });
      }
      for (const family of ["app", "worker", "runs", "admin", "database-update"]) {
        expect(ofStage(family).task.RuntimePlatform).toEqual({
          CpuArchitecture: "ARM64",
          OperatingSystemFamily: "LINUX",
        });
      }
    });

    it("replaces the app before stopping it, and stops the workers before replacing them", () => {
      const found = services(template());
      const deployment = (service: string) =>
        found[`${prefix}-${service}`]?.Properties.DeploymentConfiguration;
      expect(deployment("app")).toMatchObject({ MinimumHealthyPercent: 100, MaximumPercent: 200 });
      expect(deployment("worker")).toMatchObject({ MinimumHealthyPercent: 0, MaximumPercent: 100 });
      expect(deployment("runs")).toMatchObject({ MinimumHealthyPercent: 0, MaximumPercent: 100 });
    });

    it("gives the runs worker two minutes to put its runs down", () => {
      expect(ofStage("runs").container.StopTimeout).toBe(120);
    });

    it("runs the admin app, the worker and the runs worker", () => {
      expect(ofStage("app").container.Command).toEqual([
        "admin",
        "--listen",
        "0.0.0.0",
        "--port",
        "5190",
      ]);
      expect(ofStage("worker").container.Command).toEqual(["worker"]);
      expect(ofStage("runs").container.Command).toEqual(["worker", "--runs"]);
    });

    it("hands each service its settings", () => {
      for (const family of ["app", "worker", "runs"]) {
        expect(settings(ofStage(family).container)).toMatchObject({
          HOSTED: "true",
          COMMONS_MAX_RUNS: String(stage.maxRuns),
          COMMONS_TRUSTED_PROXIES: "2",
        });
      }
      for (const family of ["app", "runs"]) {
        expect(settings(ofStage(family).container).COMMONS_TRUMAN_URL).toBe(stage.trumanUrl);
      }
    });

    it("hands secrets by reference: the app's password to all, the secret key to app and runs", () => {
      for (const family of ["app", "worker", "runs"]) {
        const { container } = ofStage(family);
        expect(secretNames(container)).toContain("COMMONS_APP_PASSWORD");
        expect(secretNames(container).includes("COMMONS_SECRET_KEY")).toBe(family !== "worker");
        expect(Object.keys(settings(container))).not.toContain("COMMONS_APP_PASSWORD");
      }
    });

    it("builds DATABASE_URL in the container, as the app's login", () => {
      const { container } = ofStage("app");
      expect(container.EntryPoint.slice(0, 2)).toEqual(["sh", "-c"]);
      expect(container.EntryPoint[2]).toContain(
        'export DATABASE_URL="postgres://commons_app:$COMMONS_APP_PASSWORD@$DATABASE_HOST:$DATABASE_PORT/commons?sslmode=require"',
      );
      expect(container.EntryPoint[2]).toContain('exec node packages/commons/src/cli.ts "$@"');
      expect(settings(container)).toMatchObject({
        DATABASE_HOST: expect.anything(),
        DATABASE_PORT: expect.anything(),
      });
    });

    it("writes the host's prices to a file the app can read, when there are any", () => {
      const { container } = ofStage("runs");
      expect(container.EntryPoint[2]).toContain(
        'if [ -n "$COMMONS_HOST_PRICES_JSON" ]; then printf \'%s\' "$COMMONS_HOST_PRICES_JSON" > /tmp/host-prices.json; export COMMONS_HOST_PRICES=/tmp/host-prices.json; fi',
      );
    });

    it("keeps service logs for 14 days", () => {
      for (const service of ["app", "worker", "runs"]) {
        template().hasResourceProperties("AWS::Logs::LogGroup", {
          LogGroupName: `/${prefix}/${service}`,
          RetentionInDays: 14,
        });
      }
    });
  });

  describe("the one-off tasks", () => {
    it("brings the database up to date as its owner, and makes the app's login", () => {
      const { container } = ofStage("database-update");
      expect(container.Command).toEqual(["db", "migrate"]);
      expect(container.EntryPoint[2]).toContain(
        'export DATABASE_OWNER_URL="postgres://commons_owner:$DATABASE_OWNER_PASSWORD@',
      );
      expect(secretNames(container).sort()).toEqual([
        "COMMONS_APP_PASSWORD",
        "DATABASE_OWNER_PASSWORD",
      ]);
    });

    it("has an admin task, as the app's login, whose log is kept a day", () => {
      const { container } = ofStage("admin");
      expect(container.EntryPoint[2]).toContain("postgres://commons_app:");
      expect(secretNames(container)).toEqual(["COMMONS_APP_PASSWORD"]);
      template().hasResourceProperties("AWS::Logs::LogGroup", {
        LogGroupName: `/${prefix}/admin`,
        RetentionInDays: 1,
      });
      expect(container.LogConfiguration.Options["awslogs-group"]).toEqual({
        Ref: expect.stringMatching(/^AdminLogs/),
      });
    });

    it("says where the admin task runs, for sleep and wake", () => {
      const [, parameter] = resources(template(), "AWS::SSM::Parameter").find(
        ([, each]) => each.Properties.Name === `/${prefix}/admin-task`,
      ) as [string, Resource];
      const value = JSON.stringify(parameter.Properties.Value);
      expect(value).toContain(`{\\"subnets\\":[\\"${PUBLIC[0]}\\",\\"${PUBLIC[1]}\\"]`);
      expect(value).toContain('\\"securityGroups\\":[\\"');
      expect(value).toMatch(/TasksFirewall[A-Z0-9]+/);
    });
  });

  describe("the database update during a deploy", () => {
    it("runs the update's task in the services' network", () => {
      const [, update] = one(template(), "Custom::DatabaseUpdate");
      expect(JSON.stringify(update.Properties.taskDefinition)).toContain("DatabaseUpdateTask");
      expect(update.Properties.cluster).toEqual({ Ref: expect.stringContaining("Cluster") });
      expect(update.Properties.subnets).toEqual(PUBLIC);
      expect(update.Properties.logGroup).toEqual({
        Ref: expect.stringContaining("DatabaseUpdateLogs"),
      });
    });

    it("waits for the database, and every service waits for it", () => {
      const [id, update] = one(template(), "Custom::DatabaseUpdate");
      const [database] = one(template(), "AWS::RDS::DBInstance");
      expect(update.DependsOn).toContain(database);
      for (const service of Object.values(services(template()))) {
        expect(service.DependsOn).toContain(id);
      }
    });
  });

  it("tags everything that can be tagged project: long-commons", () => {
    const all = template().toJSON().Resources as Record<string, Resource & { Type: string }>;
    const tagged = Object.values(all).filter(({ Properties }) => Properties?.Tags);
    expect(tagged.length).toBeGreaterThan(5);
    for (const { Type, Properties } of tagged) {
      const tags = Properties.Tags;
      const has = Array.isArray(tags)
        ? tags.some(
            ({ Key, Value }: { Key: string; Value: string }) =>
              Key === "project" && Value === "long-commons",
          )
        : tags.project === "long-commons";
      expect(has, Type).toBe(true);
    }
    for (const type of [
      "AWS::RDS::DBInstance",
      "AWS::ECS::Cluster",
      "AWS::ECS::Service",
      "AWS::SecretsManager::Secret",
    ]) {
      template().hasResourceProperties(type, {
        Tags: Match.arrayWith([{ Key: "project", Value: "long-commons" }]),
      });
    }
  });

  it("opens no more database connections than the database allows", () => {
    // The pools the template's settings imply: the app's and the worker's 10 each (the app twice,
    // during a deploy), the runs worker's 5 and 3 for each run it holds, the update's 10, and an
    // admin task's 10.
    const most = Number(settings(ofStage("runs").container).COMMONS_MAX_RUNS);
    const app = 10 * 2 * (services(template())[`${prefix}-app`]?.Properties.DesiredCount ?? 0);
    const worker = 10 * (services(template())[`${prefix}-worker`]?.Properties.DesiredCount ?? 0);
    const implied = app + worker + (5 + 3 * most) + 10 + 10;
    expect(mostDatabaseConnections(stage)).toBe(implied);
    expect(implied).toBeLessThanOrEqual(DATABASE_CONNECTION_LIMITS[stage.databaseSize]);
  });
});

describe("what differs between the stages", () => {
  it("gives production's app and runs the host's key, made by hand, and its prices", () => {
    const runs = tasks(templates.production)["commons-production-runs"]?.container as Container;
    const app = tasks(templates.production)["commons-production-app"]?.container as Container;
    // The app signs off a launch, which checks a model the host pays for has the host's key.
    for (const container of [app, runs]) {
      expect(secretNames(container)).toContain("ANTHROPIC_API_KEY");
      const key = container.Secrets?.find(({ Name }) => Name === "ANTHROPIC_API_KEY");
      expect(JSON.stringify(key?.ValueFrom)).toContain(
        "secret:commons-production/anthropic-api-key",
      );
    }
    expect(JSON.parse(settings(runs).COMMONS_HOST_PRICES_JSON as string)).toEqual(
      production.hostPrices,
    );
    expect(JSON.parse(settings(app).COMMONS_HOST_PRICES_JSON as string)).toEqual(
      production.hostPrices,
    );
  });

  it("gives production's worker and admin task no host's key", () => {
    for (const family of ["worker", "admin", "database-update"]) {
      const { container } = tasks(templates.production)[`commons-production-${family}`] ?? {};
      expect(container, family).toBeDefined();
      expect(secretNames(container as Container), family).not.toContain("ANTHROPIC_API_KEY");
    }
  });

  it("gives no staging container a host's key or prices", () => {
    for (const { container } of Object.values(tasks(templates.staging))) {
      expect(secretNames(container)).not.toContain("ANTHROPIC_API_KEY");
      expect(Object.keys(settings(container))).not.toContain("COMMONS_HOST_PRICES_JSON");
    }
  });

  it("names no Truman on staging until it has one", () => {
    for (const { container } of Object.values(tasks(templates.staging))) {
      expect(Object.keys(settings(container))).not.toContain("COMMONS_TRUMAN_URL");
    }
  });
});
