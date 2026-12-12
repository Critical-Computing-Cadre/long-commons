import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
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

    it("passes the stack's tags to each service's tasks, so the budget counts them", () => {
      for (const service of Object.values(services(template()))) {
        expect(service.Properties.PropagateTags).toBe("SERVICE");
        expect(service.Properties.Tags).toContainEqual({ Key: "project", Value: "long-commons" });
      }
      // The one-off tasks are started with the task definition's tags (see runAdminTask and
      // run-database-update.cjs), so those carry the tag too.
      for (const family of ["admin", "database-update"]) {
        expect(ofStage(family).task.Tags).toContainEqual({ Key: "project", Value: "long-commons" });
      }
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
        "--allow-host",
        { "Fn::GetAtt": [expect.stringMatching(/^Edge/), "DomainName"] },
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

    it("lets its function tag the task it starts, and no other", () => {
      const code = readFileSync(path.join(import.meta.dirname, "run-database-update.cjs"), "utf8");
      const found = resources(template(), "AWS::Lambda::Function").filter(
        ([, each]) => each.Properties.Code.ZipFile === code,
      );
      expect(found).toHaveLength(1);
      const role = (
        (found[0] as [string, Resource])[1].Properties.Role as {
          "Fn::GetAtt": [string, string];
        }
      )["Fn::GetAtt"][0];
      const statements = resources(template(), "AWS::IAM::Policy")
        .filter(([, each]) =>
          (each.Properties.Roles as { Ref: string }[]).some(({ Ref }) => Ref === role),
        )
        .flatMap(
          ([, each]) =>
            each.Properties.PolicyDocument.Statement as {
              Action: string;
              Resource: unknown;
              Condition?: unknown;
            }[],
        );
      expect(statements.map(({ Action }) => Action)).toEqual([
        "ecs:RunTask",
        "ecs:TagResource",
        "ecs:DescribeTasks",
        "iam:PassRole",
      ]);
      const tag = statements[1] as (typeof statements)[number];
      const cluster = (resources(template(), "AWS::ECS::Cluster")[0] as [string, Resource])[0];
      expect(JSON.stringify(tag.Resource)).toContain(`:task/",{"Ref":"${cluster}"},"/*"`);
      expect(tag.Condition).toEqual({ StringEquals: { "ecs:CreateAction": "RunTask" } });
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

  describe("sleeping", () => {
    const asleepParameter = () =>
      resources(template(), "AWS::SSM::Parameter").find(
        ([, each]) => each.Properties.Name === `/${prefix}/asleep`,
      ) as [string, Resource];
    const restopFunction = () => {
      const code = readFileSync(path.join(import.meta.dirname, "restop.cjs"), "utf8");
      const found = resources(template(), "AWS::Lambda::Function").filter(
        ([, each]) => each.Properties.Code.ZipFile === code,
      );
      expect(found).toHaveLength(1);
      return found[0] as [string, Resource];
    };

    it("starts the asleep parameter as awake", () => {
      expect(asleepParameter()[1].Properties.Value).toBe("awake");
    });

    it("runs restop.cjs when RDS says the database has started", () => {
      const [functionId, restop] = restopFunction();
      const [, rule] = one(template(), "AWS::Events::Rule");
      expect(rule.Properties.EventPattern).toEqual({
        source: ["aws.rds"],
        "detail-type": ["RDS DB Instance Event"],
        detail: { EventID: ["RDS-EVENT-0088"], SourceIdentifier: [prefix] },
      });
      expect(rule.Properties.Targets).toEqual([
        expect.objectContaining({ Arn: { "Fn::GetAtt": [functionId, "Arn"] } }),
      ]);
      expect(restop.Properties.Environment.Variables).toEqual({
        PARAMETER: { Ref: asleepParameter()[0] },
        DATABASE: prefix,
      });
    });

    it("lets that function only read the parameter and stop the database", () => {
      const [, restop] = restopFunction();
      const role = (restop.Properties.Role as { "Fn::GetAtt": [string, string] })["Fn::GetAtt"][0];
      const policies = resources(template(), "AWS::IAM::Policy").filter(([, each]) =>
        (each.Properties.Roles as { Ref: string }[]).some(({ Ref }) => Ref === role),
      );
      expect(policies).toHaveLength(1);
      const statements = (policies[0] as [string, Resource])[1].Properties.PolicyDocument
        .Statement as { Action: string; Resource: unknown }[];
      expect(statements.map(({ Action }) => Action)).toEqual([
        "ssm:GetParameter",
        "rds:StopDBInstance",
      ]);
      expect(JSON.stringify(statements[0]?.Resource)).toContain(`"Ref":"${asleepParameter()[0]}"`);
      const [database] = one(template(), "AWS::RDS::DBInstance");
      expect(JSON.stringify(statements[1]?.Resource)).toContain(`:db:",{"Ref":"${database}"}`);
    });
  });

  describe("deploying from GitHub", () => {
    const deployRole = () => {
      const found = resources(template(), "AWS::IAM::Role").filter(
        ([, each]) => each.Properties.RoleName === `${prefix}-deploy`,
      );
      expect(found).toHaveLength(1);
      return found[0] as [string, Resource];
    };
    type Statement = { Action: string | string[]; Resource: unknown; Condition?: unknown };
    const statements = () => {
      const [id] = deployRole();
      const policies = resources(template(), "AWS::IAM::Policy").filter(([, each]) =>
        (each.Properties.Roles as { Ref: string }[]).some(({ Ref }) => Ref === id),
      );
      expect(policies).toHaveLength(1);
      return (policies[0] as [string, Resource])[1].Properties.PolicyDocument
        .Statement as Statement[];
    };
    const allowing = (action: string) => {
      const found = statements().filter(({ Action }) => [Action].flat().includes(action));
      expect(found).toHaveLength(1);
      return found[0] as Statement;
    };
    const idOf = (type: string, matches: (properties: Record<string, Loose>) => boolean) => {
      const found = resources(template(), type).filter(([, each]) => matches(each.Properties));
      expect(found).toHaveLength(1);
      return (found[0] as [string, Resource])[0];
    };

    it(`is ${prefix}-deploy, taken only from this repository's "${name}" environment`, () => {
      const [, role] = deployRole();
      expect(role.Properties.AssumeRolePolicyDocument.Statement).toEqual([
        {
          Action: "sts:AssumeRoleWithWebIdentity",
          Effect: "Allow",
          Principal: {
            Federated: `arn:aws:iam::${stage.account}:oidc-provider/token.actions.githubusercontent.com`,
          },
          Condition: {
            StringEquals: {
              "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
              "token.actions.githubusercontent.com:sub": `repo:Critical-Computing-Cadre@83366217/long-commons@1476220430:environment:${name}`,
            },
          },
        },
      ]);
      expect(role.Properties.MaxSessionDuration).toBe(3600);
    });

    it("uses GitHub's provider, already in the account, and makes none", () => {
      expect(resources(template(), "AWS::IAM::OIDCProvider")).toHaveLength(0);
      expect(resources(template(), "Custom::AWSCDKOpenIdConnectProvider")).toHaveLength(0);
    });

    it("may take on only the roles `cdk bootstrap --qualifier commons` made", () => {
      expect(allowing("sts:AssumeRole").Resource).toBe(
        `arn:aws:iam::${stage.account}:role/cdk-commons-*`,
      );
    });

    it("may run the admin task in this cluster, and see how it went", () => {
      const run = allowing("ecs:RunTask");
      expect(run.Action).toBe("ecs:RunTask");
      expect(JSON.stringify(run.Resource)).toContain(`:task-definition/${prefix}-admin:*`);
      const cluster = idOf("AWS::ECS::Cluster", () => true);
      expect(run.Condition).toEqual({
        ArnEquals: { "ecs:cluster": { "Fn::GetAtt": [cluster, "Arn"] } },
      });
      const describeTasks = allowing("ecs:DescribeTasks");
      expect(describeTasks.Action).toBe("ecs:DescribeTasks");
      expect(JSON.stringify(describeTasks.Resource)).toContain(`:task/",{"Ref":"${cluster}"},"/*"`);
    });

    it("may tag the admin task it starts, and only as it starts it", () => {
      const tag = allowing("ecs:TagResource");
      expect(tag.Action).toBe("ecs:TagResource");
      const cluster = idOf("AWS::ECS::Cluster", () => true);
      expect(JSON.stringify(tag.Resource)).toContain(`:task/",{"Ref":"${cluster}"},"/*"`);
      expect(tag.Condition).toEqual({ StringEquals: { "ecs:CreateAction": "RunTask" } });
    });

    it("may read the admin task's log and nothing else's", () => {
      const read = allowing("logs:GetLogEvents");
      expect(read.Action).toBe("logs:GetLogEvents");
      const group = idOf("AWS::Logs::LogGroup", (p) => p.LogGroupName === `/${prefix}/admin`);
      expect(read.Resource).toEqual({ "Fn::GetAtt": [group, "Arn"] });
    });

    it("may read the asleep parameter and where the admin task runs", () => {
      const read = allowing("ssm:GetParameter");
      expect(read.Action).toBe("ssm:GetParameter");
      const text = JSON.stringify(read.Resource);
      for (const name of [`/${prefix}/asleep`, `/${prefix}/admin-task`]) {
        const id = idOf("AWS::SSM::Parameter", (p) => p.Name === name);
        expect(text).toContain(`"Ref":"${id}"`);
      }
      expect((read.Resource as unknown[]).length).toBe(2);
    });

    it("may hand ECS only the admin task's roles", () => {
      const pass = allowing("iam:PassRole");
      const { task } = ofStage("admin");
      expect(pass.Resource).toEqual([task.TaskRoleArn, task.ExecutionRoleArn]);
      expect(pass.Condition).toEqual({
        StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" },
      });
    });

    it("may do nothing else", () => {
      expect(statements().flatMap(({ Action }) => [Action].flat())).toEqual([
        "sts:AssumeRole",
        "ecs:RunTask",
        "ecs:TagResource",
        "ecs:DescribeTasks",
        "logs:GetLogEvents",
        "ssm:GetParameter",
        "iam:PassRole",
      ]);
    });
  });

  describe("the load balancer", () => {
    it("is internal, in the private subnets", () => {
      const [, balancer] = one(template(), "AWS::ElasticLoadBalancingV2::LoadBalancer");
      expect(balancer.Properties).toMatchObject({ Scheme: "internal", Subnets: PRIVATE });
    });

    it("lets in only CloudFront's origin-facing prefix list", () => {
      const [, balancer] = one(template(), "AWS::ElasticLoadBalancingV2::LoadBalancer");
      const groups = balancer.Properties.SecurityGroups as { "Fn::GetAtt": [string, string] }[];
      expect(groups).toHaveLength(1);
      const groupId = groups[0]!["Fn::GetAtt"][0];
      const [, group] = resources(template(), "AWS::EC2::SecurityGroup").find(
        ([id]) => id === groupId,
      ) as [string, Resource];
      // Rules can sit on the group or beside it. Either way, there's one.
      const into = [
        ...((group.Properties.SecurityGroupIngress as Loose[] | undefined) ?? []),
        ...resources(template(), "AWS::EC2::SecurityGroupIngress")
          .map(([, rule]) => rule.Properties)
          .filter((rule) => rule.GroupId["Fn::GetAtt"]?.[0] === groupId),
      ];
      expect(into).toEqual([
        expect.objectContaining({
          IpProtocol: "tcp",
          FromPort: 80,
          ToPort: 80,
          SourcePrefixListId: "pl-3b927c52",
        }),
      ]);
    });

    it("sends the app's traffic to 5190, and checks /api/health there", () => {
      const [, targets] = one(template(), "AWS::ElasticLoadBalancingV2::TargetGroup");
      expect(targets.Properties).toMatchObject({
        Port: 5190,
        Protocol: "HTTP",
        TargetType: "ip",
        HealthCheckPath: "/api/health",
        HealthCheckPort: "5190",
      });
      const app = services(template())[`${prefix}-app`];
      expect(app?.Properties.LoadBalancers).toEqual([
        expect.objectContaining({ ContainerName: "app", ContainerPort: 5190 }),
      ]);
    });
  });

  describe("CloudFront", () => {
    const distribution = () => one(template(), "AWS::CloudFront::Distribution")[1];
    const config = () => distribution().Properties.DistributionConfig;
    const originOf = (id: string) =>
      (config().Origins as { Id: string; [key: string]: unknown }[]).find(
        (origin) => origin.Id === id,
      );

    it("reaches the load balancer through a VPC origin, with nothing cached", () => {
      const [vpcOriginId, vpcOrigin] = one(template(), "AWS::CloudFront::VpcOrigin");
      expect(vpcOrigin.Properties.VpcOriginEndpointConfig).toMatchObject({
        Arn: { Ref: expect.stringMatching(/^Balancer/) },
        OriginProtocolPolicy: "http-only",
        HTTPPort: 80,
      });
      const behaviour = config().DefaultCacheBehavior;
      expect(originOf(behaviour.TargetOriginId)?.VpcOriginConfig).toMatchObject({
        VpcOriginId: { "Fn::GetAtt": [vpcOriginId, "Id"] },
      });
      expect(behaviour).toMatchObject({
        CachePolicyId: cloudfront.CachePolicy.CACHING_DISABLED.cachePolicyId,
        OriginRequestPolicyId: cloudfront.OriginRequestPolicy.ALL_VIEWER.originRequestPolicyId,
        ViewerProtocolPolicy: "redirect-to-https",
      });
      expect([...behaviour.AllowedMethods].sort()).toEqual(
        ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"].sort(),
      );
    });

    it("uses PriceClass_100 and AWS's security headers, which have HSTS", () => {
      expect(config().PriceClass).toBe("PriceClass_100");
      expect(config().DefaultCacheBehavior.ResponseHeadersPolicyId).toBe(
        cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS.responseHeadersPolicyId,
      );
    });

    it("answers 502 and 503 with the asleep page, as 503, and doesn't cache it", () => {
      expect(config().CustomErrorResponses).toEqual([
        {
          ErrorCode: 502,
          ResponseCode: 503,
          ResponsePagePath: "/asleep.html",
          ErrorCachingMinTTL: 0,
        },
        {
          ErrorCode: 503,
          ResponseCode: 503,
          ResponsePagePath: "/asleep.html",
          ErrorCachingMinTTL: 0,
        },
      ]);
    });

    it("serves /asleep.html from a private bucket, through origin access control", () => {
      const behaviours = config().CacheBehaviors as { PathPattern: string; [k: string]: Loose }[];
      expect(behaviours.map(({ PathPattern }) => PathPattern)).toEqual(["/asleep.html"]);
      const asleep = behaviours[0]!;
      expect(asleep.ViewerProtocolPolicy).toBe("redirect-to-https");
      const origin = originOf(asleep.TargetOriginId) as Record<string, Loose>;
      expect(origin.OriginAccessControlId).toEqual({
        "Fn::GetAtt": [expect.stringMatching(/OriginAccessControl/), "Id"],
      });
      // Origin access control, not the old origin access identity.
      expect(origin.S3OriginConfig).toEqual({ OriginAccessIdentity: "" });
      expect(resources(template(), "AWS::CloudFront::CloudFrontOriginAccessIdentity")).toEqual([]);

      const [bucketId, bucket] = one(template(), "AWS::S3::Bucket");
      expect(JSON.stringify(origin.DomainName)).toContain(bucketId);
      expect(bucket.Properties.PublicAccessBlockConfiguration).toEqual({
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      });
      expect(bucket.Properties.WebsiteConfiguration).toBeUndefined();
      // Only CloudFront, this distribution, may read it.
      const [, policy] = one(template(), "AWS::S3::BucketPolicy");
      const reads = (
        policy.Properties.PolicyDocument.Statement as {
          Action: string | string[];
          Effect: string;
          Principal: unknown;
          Condition?: unknown;
        }[]
      ).filter(
        ({ Effect, Action }) => Effect === "Allow" && [Action].flat().includes("s3:GetObject"),
      );
      expect(reads).toEqual([
        expect.objectContaining({
          Principal: { Service: "cloudfront.amazonaws.com" },
          Condition: {
            StringEquals: {
              "AWS:SourceArn": expect.anything(),
            },
          },
        }),
      ]);
    });

    it("puts the asleep page in the bucket", () => {
      const [, put] = one(template(), "Custom::CDKBucketDeployment");
      expect(JSON.stringify(put.Properties.DestinationBucketName)).toContain(
        one(template(), "AWS::S3::Bucket")[0],
      );
    });

    it("lets the app answer on the distribution's address, and says what it is", () => {
      expect(template().findOutputs("Address").Address?.Value).toEqual({
        "Fn::GetAtt": [expect.stringMatching(/^Edge/), "DomainName"],
      });
      expect(resources(template(), "AWS::CertificateManager::Certificate")).toEqual([]);
      expect(resources(template(), "AWS::Route53::RecordSet")).toEqual([]);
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

  it("names staging's own Truman, never production's", () => {
    const staging = tasks(templates.staging);
    for (const family of ["commons-staging-app", "commons-staging-runs"]) {
      expect(settings(staging[family]!.container).COMMONS_TRUMAN_URL).toBe(
        "https://d2p2brl7b5n1g9.cloudfront.net",
      );
    }
  });
});

describe("the asleep page", () => {
  const read = () => readFileSync(path.join(import.meta.dirname, "asleep.html"), "utf8");

  it("says the Long Commons is asleep, and who can wake it", () => {
    const text = read()
      .replace(/<head>[\s\S]*<\/head>/, "")
      .replace(/<[^>]+>/g, "\n")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(text).toEqual([
      "The Long Commons is asleep or restarting.",
      "If it isn't back in a few minutes, ask the operator to wake it.",
    ]);
  });

  it("loads nothing else", () => {
    const page = read();
    expect(page).not.toMatch(/\b(src|href|srcset|action)\s*=/i);
    expect(page).not.toMatch(/@import|url\(|<script|<link|<img|<iframe/i);
  });
});

describe("a stage with its own domains", () => {
  /** Made up: no real stage has domains yet. */
  const withZone: Stage = {
    ...staging,
    domains: {
      names: ["commons.example.org", "www.commons.example.org"],
      hostedZone: { id: "Z0000000000EXAMPLE", name: "commons.example.org" },
    },
  };
  const withCertificate: Stage = {
    ...staging,
    domains: {
      names: ["commons.example.org"],
      certificateArn: "arn:aws:acm:us-east-1:966038456825:certificate/made-up",
    },
  };
  let zoned: Template;
  let certified: Template;
  beforeAll(() => {
    zoned = build(withZone);
    certified = build(withCertificate);
  });

  it("lets the app answer on each name, as well as the distribution's", () => {
    const command = tasks(zoned)["commons-staging-app"]?.container.Command;
    expect(command?.slice(5)).toEqual([
      "--allow-host",
      { "Fn::GetAtt": [expect.stringMatching(/^Edge/), "DomainName"] },
      "--allow-host",
      "commons.example.org",
      "--allow-host",
      "www.commons.example.org",
    ]);
  });

  it("gives the first name as the address", () => {
    expect(zoned.findOutputs("Address").Address?.Value).toBe("commons.example.org");
    expect(certified.findOutputs("Address").Address?.Value).toBe("commons.example.org");
  });

  it("with a zone, makes the certificate and an alias record for each name", () => {
    zoned.hasResourceProperties("AWS::CertificateManager::Certificate", {
      DomainName: "commons.example.org",
      SubjectAlternativeNames: ["www.commons.example.org"],
      ValidationMethod: "DNS",
    });
    const config = one(zoned, "AWS::CloudFront::Distribution")[1].Properties.DistributionConfig;
    expect(config.Aliases).toEqual(["commons.example.org", "www.commons.example.org"]);
    expect(config.ViewerCertificate).toMatchObject({
      AcmCertificateArn: { Ref: expect.stringMatching(/^Certificate/) },
      MinimumProtocolVersion: "TLSv1.2_2021",
      SslSupportMethod: "sni-only",
    });
    const records = resources(zoned, "AWS::Route53::RecordSet").map(([, record]) => [
      record.Properties.Name,
      record.Properties.Type,
      record.Properties.HostedZoneId,
      JSON.stringify(record.Properties.AliasTarget.DNSName),
    ]);
    expect(records.map(([name, type, zone]) => [name, type, zone]).sort()).toEqual([
      ["commons.example.org.", "A", "Z0000000000EXAMPLE"],
      ["commons.example.org.", "AAAA", "Z0000000000EXAMPLE"],
      ["www.commons.example.org.", "A", "Z0000000000EXAMPLE"],
      ["www.commons.example.org.", "AAAA", "Z0000000000EXAMPLE"],
    ]);
    for (const [, , , target] of records) expect(target).toMatch(/Edge[A-Z0-9]+.*DomainName/);
  });

  it("with a certificate made by hand, uses it and makes no records", () => {
    expect(resources(certified, "AWS::CertificateManager::Certificate")).toEqual([]);
    expect(resources(certified, "AWS::Route53::RecordSet")).toEqual([]);
    const config = one(certified, "AWS::CloudFront::Distribution")[1].Properties.DistributionConfig;
    expect(config.Aliases).toEqual(["commons.example.org"]);
    expect(config.ViewerCertificate.AcmCertificateArn).toBe(
      "arn:aws:acm:us-east-1:966038456825:certificate/made-up",
    );
  });
});

describe("alarms and the budget", () => {
  const alarms = (from: Template) =>
    Object.fromEntries(
      resources(from, "AWS::CloudWatch::Alarm").map(([, alarm]) => [
        alarm.Properties.AlarmName as string,
        alarm.Properties,
      ]),
    );

  it("staging has none of them", () => {
    for (const type of [
      "AWS::SNS::Topic",
      "AWS::CloudWatch::Alarm",
      "AWS::Route53::HealthCheck",
      "AWS::Budgets::Budget",
    ])
      expect(resources(templates.staging, type)).toEqual([]);
    expect(templates.staging.toJSON().Outputs).not.toHaveProperty("AlertsTopic");
  });

  it("production has a topic, and says where it is", () => {
    const [, topic] = one(templates.production, "AWS::SNS::Topic");
    expect(topic.Properties.TopicName).toBe("commons-production-alerts");
    expect(templates.production.toJSON().Outputs.AlertsTopic).toBeDefined();
  });

  it("production has the three alarms the sleep script switches, each sent to the topic", () => {
    const found = alarms(templates.production);
    expect(Object.keys(found).sort()).toEqual([
      "commons-production-database-connections",
      "commons-production-database-storage",
      "commons-production-health",
    ]);
    for (const alarm of Object.values(found))
      expect(JSON.stringify(alarm.AlarmActions)).toContain("Alerts");
  });

  it("alarms on under 2 GB of free storage and over 150 connections", () => {
    const found = alarms(templates.production);
    const storage = found["commons-production-database-storage"];
    expect(storage).toMatchObject({
      MetricName: "FreeStorageSpace",
      Namespace: "AWS/RDS",
      Threshold: 2 * 1024 ** 3,
      ComparisonOperator: "LessThanThreshold",
    });
    const connections = found["commons-production-database-connections"];
    expect(connections).toMatchObject({
      MetricName: "DatabaseConnections",
      Namespace: "AWS/RDS",
      Threshold: 150,
      ComparisonOperator: "GreaterThanThreshold",
      AlarmDescription: "The database has over 150 connections open. It allows 176.",
    });
  });

  it("takes the connections alarm from the database's size, 26 under its limit", () => {
    const micro = alarms(build({ ...production, databaseSize: "micro" }))[
      "commons-production-database-connections"
    ];
    expect(micro).toMatchObject({
      Threshold: DATABASE_CONNECTION_LIMITS.micro - 26,
      AlarmDescription: "The database has over 48 connections open. It allows 74.",
    });
  });

  it("checks https://<Address>/api/health every 30 seconds, and alarms when it fails", () => {
    const [id, check] = one(templates.production, "AWS::Route53::HealthCheck");
    const config = check.Properties.HealthCheckConfig as Record<string, unknown>;
    expect(config).toMatchObject({
      Type: "HTTPS",
      ResourcePath: "/api/health",
      Port: 443,
      RequestInterval: 30,
      EnableSNI: true,
    });
    const address = templates.production.toJSON().Outputs.Address.Value;
    expect(config.FullyQualifiedDomainName).toEqual(address);
    const health = alarms(templates.production)["commons-production-health"] ?? {};
    expect(health).toMatchObject({
      Namespace: "AWS/Route53",
      MetricName: "HealthCheckStatus",
      ComparisonOperator: "LessThanThreshold",
      Threshold: 1,
    });
    expect(JSON.stringify(health.Dimensions)).toContain(id);
  });

  it("has a budget of 75 dollars for the Long Commons alone", () => {
    const [, budget] = one(templates.production, "AWS::Budgets::Budget");
    interface Notice {
      Notification: { NotificationType: string; Threshold: number; ThresholdType: string };
      Subscribers: unknown;
    }
    const { Budget, NotificationsWithSubscribers } = budget.Properties as unknown as {
      Budget: Record<string, unknown>;
      NotificationsWithSubscribers: Notice[];
    };
    expect(Budget.BudgetLimit).toEqual({ Amount: 75, Unit: "USD" });
    expect(Budget.TimeUnit).toBe("MONTHLY");
    expect(Budget.CostFilters).toEqual({ TagKeyValue: ["user:project$long-commons"] });
    expect(
      NotificationsWithSubscribers.map((n) => [
        n.Notification.NotificationType,
        n.Notification.Threshold,
        n.Notification.ThresholdType,
      ]).sort(),
    ).toEqual([
      ["ACTUAL", 100, "PERCENTAGE"],
      ["FORECASTED", 80, "PERCENTAGE"],
    ]);
    for (const n of NotificationsWithSubscribers)
      expect(JSON.stringify(n.Subscribers)).toContain("Alerts");
  });

  it("lets the budget publish to the topic", () => {
    const [, policy] = one(templates.production, "AWS::SNS::TopicPolicy");
    expect(JSON.stringify(policy.Properties.PolicyDocument)).toContain("budgets.amazonaws.com");
  });
});
