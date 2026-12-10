import { readFileSync } from "node:fs";
import path from "node:path";
import { CustomResource, Duration, RemovalPolicy, Stack, type StackProps, Tags } from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import * as ssm from "aws-cdk-lib/aws-ssm";
import { IgnoreMode } from "aws-cdk-lib/core";
import * as cr from "aws-cdk-lib/custom-resources";
import type { Construct } from "constructs";
import type { Stage } from "./stages.ts";

/** These would need escaping in a database address, so the owner's password leaves them out. */
const NOT_SAFE_IN_ADDRESS = " !\"#$%&'()*+,/:;<=>?@[\\]^`{|}~";

/** The database's name, and its two logins (ADR 28). `db migrate` makes the app's login. */
const DATABASE_NAME = "commons";
const APP_LOGIN = "commons_app";
const OWNER_LOGIN = "commons_owner";
/** The variable each container reads the app login's password from. `db migrate` reads it too. */
const APP_PASSWORD = "COMMONS_APP_PASSWORD";
const DATABASE_PORT = 5432;
const ADMIN_PORT = 5190;
/** Where the image's command line is: the Dockerfile's ENTRYPOINT, which the wrapper replaces. */
const CLI = "packages/commons/src/cli.ts";

/**
 * A container's entry point, which puts together what the command line reads and then runs it with
 * the container's command as its arguments. ECS leaves `$NAME` alone for the shell. It's never
 * written `${NAME}`, which CloudFormation's checks take for one of its own.
 * - The database's address: Secrets Manager holds only the password, so the address is put
 *   together here, in `urlVariable` (DATABASE_URL, or DATABASE_OWNER_URL for `db migrate`).
 * - The host's prices: they come as JSON in COMMONS_HOST_PRICES_JSON, and the command line reads
 *   them from the file COMMONS_HOST_PRICES names, so they're written to one.
 */
export function withDatabaseAddress(
  login: string,
  passwordVariable: string,
  urlVariable = "DATABASE_URL",
): string[] {
  const prices = `if [ -n "$COMMONS_HOST_PRICES_JSON" ]; then printf '%s' "$COMMONS_HOST_PRICES_JSON" > /tmp/host-prices.json; export COMMONS_HOST_PRICES=/tmp/host-prices.json; fi`;
  const address = `export ${urlVariable}="postgres://${login}:$${passwordVariable}@$DATABASE_HOST:$DATABASE_PORT/${DATABASE_NAME}?sslmode=require"`;
  return ["sh", "-c", `${prices}; ${address}; exec node ${CLI} "$@"`, "sh"];
}

export interface CommonsStackProps extends StackProps {
  stage: Stage;
  /** Where the Dockerfile is: the repository's root. */
  imageDirectory: string;
}

/** One hosted Long Commons, in Truman's network. See docs/plans/phase-5-part-4.md. */
export class CommonsStack extends Stack {
  constructor(scope: Construct, id: string, props: CommonsStackProps) {
    const { stage } = props;
    const prefix = `commons-${stage.name}`;
    super(scope, id, {
      ...props,
      stackName: prefix,
      description: stage.holdsRealData
        ? `The Long Commons ${stage.name}. Holds real participants' data.`
        : `The Long Commons ${stage.name}. For testing. No real participants.`,
      terminationProtection: stage.holdsRealData,
    });

    Tags.of(this).add("project", "long-commons");

    /** Whether something that holds data survives being removed from here. */
    const removalPolicy = stage.holdsRealData ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    // Truman's network, found by its name when `cdk synth` looks it up and kept in cdk.context.json.
    // It has no NAT gateway: the containers sit in public subnets so they can reach AWS, Truman and
    // the model providers, and the database is in subnets with no route to the internet at all.
    const vpc = ec2.Vpc.fromLookup(this, "Network", {
      tags: { Name: `truman3-${stage.name}/Network` },
    });
    const privateSubnets = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };
    const publicSubnets = { subnetType: ec2.SubnetType.PUBLIC };

    // Secrets. Each goes to a container by reference, and never as a plain setting.
    const appPassword = new secrets.Secret(this, "AppDatabasePassword", {
      secretName: `${prefix}/database-app-password`,
      description: `The password for ${APP_LOGIN}, the database login the Long Commons uses.`,
      generateSecretString: { excludePunctuation: true, passwordLength: 40 },
      removalPolicy,
    });
    // 43 of these characters read as base64 make the 32 bytes COMMONS_SECRET_KEY has to be.
    const secretKey = new secrets.Secret(this, "SecretKey", {
      secretName: `${prefix}/commons-secret-key`,
      description: "COMMONS_SECRET_KEY, which seals labs' grants and keys.",
      generateSecretString: { excludePunctuation: true, passwordLength: 43 },
      removalPolicy,
    });
    const ownerSecret = new rds.DatabaseSecret(this, "OwnerDatabaseLogin", {
      secretName: `${prefix}/database-owner`,
      username: OWNER_LOGIN,
      excludeCharacters: NOT_SAFE_IN_ADDRESS,
    });
    // A kept database is no use without the password that opens it.
    ownerSecret.applyRemovalPolicy(removalPolicy);
    // Made by hand, so the key never passes through the repo or a deploy.
    const hostAnthropicKey = stage.hostKeySecrets
      ? secrets.Secret.fromSecretNameV2(this, "HostAnthropicKey", stage.hostKeySecrets.anthropic)
      : undefined;

    const tasksFirewall = new ec2.SecurityGroup(this, "TasksFirewall", {
      vpc,
      description: "The Long Commons containers and one-off tasks.",
    });

    const database = new rds.DatabaseInstance(this, "Database", {
      instanceIdentifier: prefix,
      port: DATABASE_PORT,
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_18 }),
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T4G,
        stage.databaseSize === "small" ? ec2.InstanceSize.SMALL : ec2.InstanceSize.MICRO,
      ),
      vpc,
      vpcSubnets: privateSubnets,
      publiclyAccessible: false,
      multiAz: false,
      databaseName: DATABASE_NAME,
      credentials: rds.Credentials.fromSecret(ownerSecret),
      storageEncrypted: true,
      storageType: rds.StorageType.GP3,
      allocatedStorage: stage.databaseStorageGb,
      backupRetention: Duration.days(stage.backupDays),
      deletionProtection: stage.holdsRealData,
      // Staging's database leaves a snapshot when it's removed, and production's is kept.
      removalPolicy: stage.holdsRealData ? RemovalPolicy.RETAIN : RemovalPolicy.SNAPSHOT,
      deleteAutomatedBackups: !stage.holdsRealData,
    });
    database.connections.allowFrom(
      tasksFirewall,
      ec2.Port.tcp(DATABASE_PORT),
      "From the containers and tasks",
    );

    // The image, built on this computer and sent to AWS by `cdk deploy`. .dockerignore keeps to a
    // list of what's needed, so .env can't get in.
    const image = ecs.ContainerImage.fromAsset(props.imageDirectory, {
      platform: Platform.LINUX_ARM64,
      ignoreMode: IgnoreMode.DOCKER,
    });
    const cluster = new ecs.Cluster(this, "Cluster", { clusterName: prefix, vpc });
    const logGroup = (id: string, name: string, retention: logs.RetentionDays) =>
      new logs.LogGroup(this, id, {
        logGroupName: `/${prefix}/${name}`,
        retention,
        removalPolicy: RemovalPolicy.DESTROY,
      });
    const taskDefinition = (id: string, family: string, cpu: number, memoryLimitMiB: number) =>
      new ecs.FargateTaskDefinition(this, id, {
        family: `${prefix}-${family}`,
        cpu,
        memoryLimitMiB,
        runtimePlatform: {
          cpuArchitecture: ecs.CpuArchitecture.ARM64,
          operatingSystemFamily: ecs.OperatingSystemFamily.LINUX,
        },
      });
    const databaseLocation = {
      DATABASE_HOST: database.instanceEndpoint.hostname,
      DATABASE_PORT: database.instanceEndpoint.port.toString(),
    };
    const settings = {
      ...databaseLocation,
      HOSTED: "true",
      COMMONS_MAX_RUNS: String(stage.maxRuns),
      // CloudFront, then the load balancer.
      COMMONS_TRUSTED_PROXIES: "2",
    };
    // What the admin app and the runs worker need besides: where Truman is, and the host's prices.
    const forRuns = {
      ...(stage.trumanUrl ? { COMMONS_TRUMAN_URL: stage.trumanUrl } : {}),
      ...(stage.hostPrices ? { COMMONS_HOST_PRICES_JSON: JSON.stringify(stage.hostPrices) } : {}),
    };
    const asApp = {
      entryPoint: withDatabaseAddress(APP_LOGIN, APP_PASSWORD),
      image,
    };
    const appPasswordSecret = { [APP_PASSWORD]: ecs.Secret.fromSecretsManager(appPassword) };
    const secretKeySecret = { COMMONS_SECRET_KEY: ecs.Secret.fromSecretsManager(secretKey) };
    // The host's key, for the models the host pays for: the app checks it when it signs off a
    // launch, and the runs worker uses it. The plain worker and the one-off tasks never get it.
    const hostKeySecret: Record<string, ecs.Secret> = hostAnthropicKey
      ? { ANTHROPIC_API_KEY: ecs.Secret.fromSecretsManager(hostAnthropicKey) }
      : {};

    // The admin app.
    const appTask = taskDefinition("AppTask", "app", stage.appCpu, stage.appMemoryMb);
    appTask.addContainer("app", {
      ...asApp,
      command: ["admin", "--listen", "0.0.0.0", "--port", String(ADMIN_PORT)],
      environment: { ...settings, ...forRuns },
      secrets: { ...appPasswordSecret, ...secretKeySecret, ...hostKeySecret },
      logging: ecs.LogDrivers.awsLogs({
        logGroup: logGroup("AppLogs", "app", logs.RetentionDays.TWO_WEEKS),
        streamPrefix: "app",
      }),
      portMappings: [{ containerPort: ADMIN_PORT }],
    });

    // The jobs labs ask for: simulations and sweeps.
    const workerTask = taskDefinition(
      "WorkerTask",
      "worker",
      stage.workerCpu,
      stage.workerMemoryMb,
    );
    workerTask.addContainer("worker", {
      ...asApp,
      command: ["worker"],
      environment: settings,
      secrets: appPasswordSecret,
      logging: ecs.LogDrivers.awsLogs({
        logGroup: logGroup("WorkerLogs", "worker", logs.RetentionDays.TWO_WEEKS),
        streamPrefix: "worker",
      }),
    });

    // The runs labs launch.
    const runsTask = taskDefinition("RunsTask", "runs", stage.runsCpu, stage.runsMemoryMb);
    runsTask.addContainer("runs", {
      ...asApp,
      command: ["worker", "--runs"],
      environment: { ...settings, ...forRuns },
      secrets: {
        ...appPasswordSecret,
        ...secretKeySecret,
        ...hostKeySecret,
      },
      // Time to put down the runs it holds, for the next runs worker to take up.
      stopTimeout: Duration.seconds(120),
      logging: ecs.LogDrivers.awsLogs({
        logGroup: logGroup("RunsLogs", "runs", logs.RetentionDays.TWO_WEEKS),
        streamPrefix: "runs",
      }),
    });

    // The database update, the only thing that gets the owner's login. It makes the app's login too.
    const updateLogs = logGroup(
      "DatabaseUpdateLogs",
      "database-update",
      logs.RetentionDays.TWO_WEEKS,
    );
    const updateTask = taskDefinition(
      "DatabaseUpdateTask",
      "database-update",
      stage.appCpu,
      stage.appMemoryMb,
    );
    updateTask.addContainer("task", {
      image,
      entryPoint: withDatabaseAddress(OWNER_LOGIN, "DATABASE_OWNER_PASSWORD", "DATABASE_OWNER_URL"),
      command: ["db", "migrate"],
      environment: databaseLocation,
      secrets: {
        DATABASE_OWNER_PASSWORD: ecs.Secret.fromSecretsManager(ownerSecret, "password"),
        ...appPasswordSecret,
      },
      logging: ecs.LogDrivers.awsLogs({ logGroup: updateLogs, streamPrefix: "database-update" }),
    });

    // One-off commands, such as `hosting busy` before sleep and deploys. Its log is kept a day,
    // since making a lab prints its first owner's password.
    const adminTask = taskDefinition("AdminTask", "admin", stage.appCpu, stage.appMemoryMb);
    adminTask.addContainer("task", {
      ...asApp,
      command: ["hosting", "busy"],
      environment: { ...settings },
      secrets: appPasswordSecret,
      logging: ecs.LogDrivers.awsLogs({
        logGroup: logGroup("AdminLogs", "admin", logs.RetentionDays.ONE_DAY),
        streamPrefix: "admin",
      }),
    });

    /**
     * A service in the public subnets, behind the tasks' firewall. The app's new copy starts before
     * the old one stops. A worker's old copy stops first, so two never take the same work.
     */
    const service = (
      id: string,
      name: string,
      task: ecs.FargateTaskDefinition,
      deployment: { minHealthyPercent: number; maxHealthyPercent: number },
    ) =>
      new ecs.FargateService(this, id, {
        serviceName: `${prefix}-${name}`,
        cluster,
        taskDefinition: task,
        desiredCount: 1,
        assignPublicIp: true,
        vpcSubnets: publicSubnets,
        securityGroups: [tasksFirewall],
        ...deployment,
        circuitBreaker: { rollback: true },
      });
    const services = [
      service("App", "app", appTask, { minHealthyPercent: 100, maxHealthyPercent: 200 }),
      service("Worker", "worker", workerTask, { minHealthyPercent: 0, maxHealthyPercent: 100 }),
      service("Runs", "runs", runsTask, { minHealthyPercent: 0, maxHealthyPercent: 100 }),
    ];

    const subnets = vpc.selectSubnets(publicSubnets).subnetIds;
    // Where sleep and wake run the admin task.
    new ssm.StringParameter(this, "AdminTaskNetwork", {
      parameterName: `/${prefix}/admin-task`,
      description: `Where ${adminTask.family} runs: its subnets and firewall.`,
      stringValue: this.toJsonString({
        subnets,
        securityGroups: [tasksFirewall.securityGroupId],
      }),
    });

    // Every deploy brings the database up to date before it touches the services. This starts the
    // update's task and waits for it, and each service waits for this, so the old services keep
    // running until the tables are ready. If the update fails, the deploy fails.
    const runUpdate = new lambda.Function(this, "RunDatabaseUpdate", {
      functionName: `${prefix}-run-database-update`,
      description: "Runs the database update during a deploy, and waits for it.",
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromInline(
        readFileSync(path.join(import.meta.dirname, "run-database-update.cjs"), "utf8"),
      ),
      timeout: Duration.minutes(15),
      logGroup: logGroup(
        "RunDatabaseUpdateLogs",
        "run-database-update",
        logs.RetentionDays.TWO_WEEKS,
      ),
    });
    // It may start this one task and see how it went. Nothing else.
    runUpdate.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ecs:RunTask"],
        resources: [
          this.formatArn({
            service: "ecs",
            resource: "task-definition",
            resourceName: `${updateTask.family}:*`,
          }),
        ],
        conditions: { ArnEquals: { "ecs:cluster": cluster.clusterArn } },
      }),
    );
    runUpdate.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ecs:DescribeTasks"],
        resources: [
          this.formatArn({
            service: "ecs",
            resource: "task",
            resourceName: `${cluster.clusterName}/*`,
          }),
        ],
      }),
    );
    // Starting a task means handing it the roles it runs as.
    runUpdate.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["iam:PassRole"],
        resources: [updateTask.taskRole.roleArn, updateTask.obtainExecutionRole().roleArn],
        conditions: { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } },
      }),
    );
    const databaseUpdate = new CustomResource(this, "DatabaseUpdate", {
      resourceType: "Custom::DatabaseUpdate",
      serviceToken: new cr.Provider(this, "DatabaseUpdateProvider", {
        onEventHandler: runUpdate,
      }).serviceToken,
      properties: {
        cluster: cluster.clusterName,
        // A new image makes a new revision of the task, which is what makes this run again.
        taskDefinition: updateTask.taskDefinitionArn,
        subnets,
        securityGroups: [tasksFirewall.securityGroupId],
        logGroup: updateLogs.logGroupName,
      },
    });
    // The task needs its roles' permissions and the database to be there.
    databaseUpdate.node.addDependency(updateTask, database, runUpdate);
    for (const each of services) each.node.addDependency(databaseUpdate);
  }
}
