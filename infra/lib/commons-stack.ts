import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CfnOutput,
  CustomResource,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Tags,
} from "aws-cdk-lib";
import * as budgets from "aws-cdk-lib/aws-budgets";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as alarmActions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as elb from "aws-cdk-lib/aws-elasticloadbalancingv2";
import * as events from "aws-cdk-lib/aws-events";
import * as eventTargets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as rds from "aws-cdk-lib/aws-rds";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as route53Targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as deploy from "aws-cdk-lib/aws-s3-deployment";
import * as secrets from "aws-cdk-lib/aws-secretsmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as ssm from "aws-cdk-lib/aws-ssm";
import { IgnoreMode } from "aws-cdk-lib/core";
import * as cr from "aws-cdk-lib/custom-resources";
import type { Construct } from "constructs";
import { DATABASE_CONNECTION_LIMITS, type Stage } from "./stages.ts";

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
/** CloudFront's origin-facing prefix list, by region: the only addresses the load balancer lets in. */
const CLOUDFRONT_PREFIX_LISTS: Record<string, string> = { "us-east-1": "pl-3b927c52" };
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

    // The load balancer has no public address. CloudFront reaches it from inside the network.
    const balancerFirewall = new ec2.SecurityGroup(this, "BalancerFirewall", {
      vpc,
      description: "The load balancer for the admin app. Only CloudFront gets in.",
      allowAllOutbound: false,
    });
    const prefixList = CLOUDFRONT_PREFIX_LISTS[stage.region];
    if (!prefixList) {
      throw new Error(`Add CloudFront's prefix list for ${stage.region} to commons-stack.ts.`);
    }
    balancerFirewall.addIngressRule(
      ec2.Peer.prefixList(prefixList),
      ec2.Port.tcp(80),
      "From CloudFront",
    );
    const balancer = new elb.ApplicationLoadBalancer(this, "Balancer", {
      vpc,
      vpcSubnets: privateSubnets,
      internetFacing: false,
      securityGroup: balancerFirewall,
      dropInvalidHeaderFields: true,
    });

    // The page CloudFront shows while the app is asleep or restarting. Only CloudFront can read it.
    const asleepBucket = new s3.Bucket(this, "Asleep", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Only the page is here, and a deploy puts it back.
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // With a zone in this account, the stack makes the certificate and the records itself, as
    // Truman's does.
    const zone =
      stage.domains && "hostedZone" in stage.domains
        ? route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
            hostedZoneId: stage.domains.hostedZone.id,
            zoneName: stage.domains.hostedZone.name,
          })
        : null;
    const certificate = !stage.domains
      ? null
      : "certificateArn" in stage.domains
        ? acm.Certificate.fromCertificateArn(this, "Certificate", stage.domains.certificateArn)
        : new acm.Certificate(this, "Certificate", {
            domainName: stage.domains.names[0],
            subjectAlternativeNames: stage.domains.names.slice(1),
            validation: acm.CertificateValidation.fromDns(zone as route53.IHostedZone),
          });

    // CloudFront is the one way in. Nothing the app answers is cached. When the app doesn't answer
    // (asleep, or a deploy replacing it), people get the asleep page, checked afresh each time.
    const security = cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS;
    const asleepPage = {
      responseHttpStatus: 503,
      responsePagePath: "/asleep.html",
      ttl: Duration.seconds(0),
    };
    const distribution = new cloudfront.Distribution(this, "Edge", {
      comment: `The Long Commons ${stage.name}`,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      ...(stage.domains && certificate
        ? {
            domainNames: stage.domains.names,
            minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
            certificate,
          }
        : {}),
      defaultBehavior: {
        origin: origins.VpcOrigin.withApplicationLoadBalancer(balancer, {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          httpPort: 80,
          readTimeout: Duration.seconds(60),
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
        responseHeadersPolicy: security,
      },
      additionalBehaviors: {
        "/asleep.html": {
          origin: origins.S3BucketOrigin.withOriginAccessControl(asleepBucket),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          responseHeadersPolicy: security,
        },
      },
      errorResponses: [
        { httpStatus: 502, ...asleepPage },
        { httpStatus: 503, ...asleepPage },
      ],
    });
    new deploy.BucketDeployment(this, "AsleepPage", {
      sources: [
        deploy.Source.data(
          "asleep.html",
          readFileSync(path.join(import.meta.dirname, "asleep.html"), "utf8"),
        ),
      ],
      destinationBucket: asleepBucket,
      contentType: "text/html; charset=utf-8",
      cacheControl: [deploy.CacheControl.noCache()],
    });
    if (zone && stage.domains) {
      for (const [index, name] of stage.domains.names.entries()) {
        const target = route53.RecordTarget.fromAlias(
          new route53Targets.CloudFrontTarget(distribution),
        );
        new route53.ARecord(this, `Address${index + 1}`, { zone, recordName: name, target });
        new route53.AaaaRecord(this, `Address${index + 1}Ipv6`, {
          zone,
          recordName: name,
          target,
        });
      }
    }
    // The names the app answers on. CloudFront passes on the viewer's Host, which has no port.
    const hostNames = [distribution.distributionDomainName, ...(stage.domains?.names ?? [])];
    const address = stage.domains?.names[0] ?? distribution.distributionDomainName;
    new CfnOutput(this, "Address", {
      value: address,
      description: "Where the Long Commons is, without https://",
    });

    // Alarms and a budget, on the stage that has a monthly budget (production). They go to a topic
    // whose email subscribers are added by hand. Sleep turns these alarms' actions off and wake turns
    // them on, by name.
    if (stage.monthlyBudget !== undefined) {
      const topic = new sns.Topic(this, "Alerts", {
        topicName: `${prefix}-alerts`,
        displayName: `Long Commons ${stage.name}`,
      });
      topic.addToResourcePolicy(
        new iam.PolicyStatement({
          actions: ["sns:Publish"],
          principals: [new iam.ServicePrincipal("budgets.amazonaws.com")],
          resources: [topic.topicArn],
        }),
      );
      const alarm = (
        name: string,
        description: string,
        metric: cloudwatch.IMetric,
        threshold: number,
        comparisonOperator: cloudwatch.ComparisonOperator,
        evaluationPeriods: number,
      ) => {
        new cloudwatch.Alarm(this, `Alarm-${name}`, {
          alarmName: `${prefix}-${name}`,
          alarmDescription: description,
          metric,
          threshold,
          comparisonOperator,
          evaluationPeriods,
          treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
        }).addAlarmAction(new alarmActions.SnsAction(topic));
      };
      const fiveMinutes = { period: Duration.minutes(5) };
      alarm(
        "database-storage",
        "The database has under 2 GB of space left.",
        database.metricFreeStorageSpace(fiveMinutes),
        2 * 1024 ** 3,
        cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
        1,
      );
      // 26 under what the database allows: 150 of 176 on a small one.
      const connectionLimit = DATABASE_CONNECTION_LIMITS[stage.databaseSize];
      const tooMany = connectionLimit - 26;
      alarm(
        "database-connections",
        `The database has over ${tooMany} connections open. It allows ${connectionLimit}.`,
        database.metric("DatabaseConnections", { ...fiveMinutes, statistic: "Maximum" }),
        tooMany,
        cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        1,
      );
      // This looks from outside AWS, the way a participant's browser does, so DNS, a certificate or
      // CloudFront going wrong is noticed too. Route 53's metrics are in us-east-1, as this stack is.
      const check = new route53.CfnHealthCheck(this, "Reach", {
        healthCheckConfig: {
          type: "HTTPS",
          fullyQualifiedDomainName: address,
          resourcePath: "/api/health",
          port: 443,
          enableSni: true,
          requestInterval: 30,
          failureThreshold: 3,
        },
        healthCheckTags: [{ key: "Name", value: prefix }],
      });
      alarm(
        "health",
        `https://${address}/api/health hasn't answered from outside AWS for 2 minutes.`,
        new cloudwatch.Metric({
          namespace: "AWS/Route53",
          metricName: "HealthCheckStatus",
          dimensionsMap: { HealthCheckId: check.attrHealthCheckId },
          statistic: "Minimum",
          period: Duration.minutes(1),
        }),
        1,
        cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
        2,
      );

      // Only what is tagged project=long-commons counts, so Truman's costs in this account don't.
      const notify = (notificationType: "ACTUAL" | "FORECASTED", threshold: number) => ({
        notification: {
          notificationType,
          comparisonOperator: "GREATER_THAN",
          threshold,
          thresholdType: "PERCENTAGE",
        },
        subscribers: [{ subscriptionType: "SNS", address: topic.topicArn }],
      });
      new budgets.CfnBudget(this, "Budget", {
        budget: {
          budgetName: `${prefix}-monthly`,
          budgetType: "COST",
          timeUnit: "MONTHLY",
          budgetLimit: { amount: stage.monthlyBudget, unit: "USD" },
          costFilters: { TagKeyValue: ["user:project$long-commons"] },
        },
        notificationsWithSubscribers: [notify("FORECASTED", 80), notify("ACTUAL", 100)],
      });
      new CfnOutput(this, "AlertsTopic", {
        value: topic.topicArn,
        description:
          "Where alarms and the budget are sent. Subscribe an email with: aws sns subscribe --topic-arn <this> --protocol email --notification-endpoint <email>",
      });
    }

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
      command: [
        "admin",
        "--listen",
        "0.0.0.0",
        "--port",
        String(ADMIN_PORT),
        ...hostNames.flatMap((name) => ["--allow-host", name]),
      ],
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
    const adminLogs = logGroup("AdminLogs", "admin", logs.RetentionDays.ONE_DAY);
    adminTask.addContainer("task", {
      ...asApp,
      command: ["hosting", "busy"],
      environment: { ...settings },
      secrets: appPasswordSecret,
      logging: ecs.LogDrivers.awsLogs({ logGroup: adminLogs, streamPrefix: "admin" }),
    });

    /**
     * A service in the public subnets, behind the tasks' firewall. The app's new copy starts before
     * the old one stops. A worker's old copy stops first, so two never take the same work.
     */
    const service = (
      id: string,
      name: string,
      task: ecs.FargateTaskDefinition,
      deployment: {
        minHealthyPercent: number;
        maxHealthyPercent: number;
        healthCheckGracePeriod?: Duration;
      },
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
        // The stack's tags, project=long-commons among them, go on each task, so the budget sees
        // what the containers cost.
        propagateTags: ecs.PropagatedTagSource.SERVICE,
      });
    const appService = service("App", "app", appTask, {
      minHealthyPercent: 100,
      maxHealthyPercent: 200,
      // Time to start before the load balancer's checks count.
      healthCheckGracePeriod: Duration.seconds(60),
    });
    const services = [
      appService,
      service("Worker", "worker", workerTask, { minHealthyPercent: 0, maxHealthyPercent: 100 }),
      service("Runs", "runs", runsTask, { minHealthyPercent: 0, maxHealthyPercent: 100 }),
    ];

    // The load balancer sends everything to the app, and lets it into the tasks' firewall on 5190.
    balancer
      .addListener("Http", { port: 80, protocol: elb.ApplicationProtocol.HTTP, open: false })
      .addTargets("App", {
        port: ADMIN_PORT,
        protocol: elb.ApplicationProtocol.HTTP,
        targets: [appService.loadBalancerTarget({ containerName: "app" })],
        healthCheck: {
          path: "/api/health",
          port: String(ADMIN_PORT),
          interval: Duration.seconds(30),
        },
        deregistrationDelay: Duration.seconds(30),
      });

    const subnets = vpc.selectSubnets(publicSubnets).subnetIds;
    // Where sleep, wake and a deploy run the admin task.
    const adminTaskNetwork = new ssm.StringParameter(this, "AdminTaskNetwork", {
      parameterName: `/${prefix}/admin-task`,
      description: `Where ${adminTask.family} runs: its subnets and firewall.`,
      stringValue: this.toJsonString({
        subnets,
        securityGroups: [tasksFirewall.securityGroupId],
      }),
    });

    // Whether the stage is asleep: `asleep`, `waking` or `awake`. Sleep and wake set it, and a
    // deploy reads it. A deploy leaves it as it is, since "awake" here never changes.
    const asleep = new ssm.StringParameter(this, "AsleepState", {
      parameterName: `/${prefix}/asleep`,
      description: "Whether this stage is asleep: asleep, waking or awake.",
      stringValue: "awake",
    });

    // RDS starts a stopped database again after 7 days. While the stage is asleep, this stops it.
    const restop = new lambda.Function(this, "RestopDatabase", {
      functionName: `${prefix}-restop-database`,
      description: "Stops the database again when RDS starts it while the stage is asleep.",
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromInline(
        readFileSync(path.join(import.meta.dirname, "restop.cjs"), "utf8"),
      ),
      timeout: Duration.seconds(30),
      environment: { PARAMETER: asleep.parameterName, DATABASE: prefix },
      logGroup: logGroup("RestopDatabaseLogs", "restop-database", logs.RetentionDays.TWO_WEEKS),
    });
    // It may read whether the stage is asleep, and stop this database. Nothing else.
    restop.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: [asleep.parameterArn],
      }),
    );
    restop.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["rds:StopDBInstance"],
        resources: [database.instanceArn],
      }),
    );
    new events.Rule(this, "DatabaseStarted", {
      description: `When ${prefix}'s database has started.`,
      eventPattern: {
        source: ["aws.rds"],
        detailType: ["RDS DB Instance Event"],
        detail: { EventID: ["RDS-EVENT-0088"], SourceIdentifier: [prefix] },
      },
      targets: [new eventTargets.LambdaFunction(restop)],
    });

    /**
     * A one-off task is started with its task definition's tags, so the budget counts it. ECS asks
     * whoever starts it for leave to tag it, only as it's made, in this cluster.
     */
    const tagTasksAsStarted = () =>
      new iam.PolicyStatement({
        actions: ["ecs:TagResource"],
        resources: [
          this.formatArn({
            service: "ecs",
            resource: "task",
            resourceName: `${cluster.clusterName}/*`,
          }),
        ],
        conditions: { StringEquals: { "ecs:CreateAction": "RunTask" } },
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
    runUpdate.addToRolePolicy(tagTasksAsStarted());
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

    // Deploys from GitHub Actions, as Truman's are. GitHub holds no AWS keys. Each run proves to
    // AWS which repository and which GitHub environment it's running in, and AWS lets it take this
    // role only if both match. Truman's stack made the account's GitHub provider, so this uses it.
    if (stage.deployFrom) {
      const { owner, ownerId, name, repositoryId } = stage.deployFrom;
      // How GitHub names this repository to AWS: by name and by permanent number.
      const repository = `repo:${owner}@${ownerId}/${name}@${repositoryId}`;
      const github = iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(
        this,
        "GitHub",
        `arn:aws:iam::${this.account}:oidc-provider/token.actions.githubusercontent.com`,
      );
      const deployer = new iam.Role(this, "Deployer", {
        roleName: `${prefix}-deploy`,
        description: `Lets ${owner}/${name}'s Actions deploy ${stage.name}, from its "${stage.name}" environment.`,
        maxSessionDuration: Duration.hours(1),
        assumedBy: new iam.FederatedPrincipal(
          github.openIdConnectProviderArn,
          {
            StringEquals: {
              "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
              "token.actions.githubusercontent.com:sub": `${repository}:environment:${stage.name}`,
            },
          },
          "sts:AssumeRoleWithWebIdentity",
        ),
      });
      // It deploys by taking on the roles `cdk bootstrap --qualifier commons` made, as a person's
      // deploy does.
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["sts:AssumeRole"],
          resources: [`arn:aws:iam::${this.account}:role/cdk-commons-*`],
        }),
      );
      // Before it deploys, it reads whether the stage is asleep, and runs `hosting busy` in the
      // admin task to see whether launched runs are going.
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["ecs:RunTask"],
          resources: [
            this.formatArn({
              service: "ecs",
              resource: "task-definition",
              resourceName: `${adminTask.family}:*`,
            }),
          ],
          conditions: { ArnEquals: { "ecs:cluster": cluster.clusterArn } },
        }),
      );
      deployer.addToPolicy(tagTasksAsStarted());
      deployer.addToPolicy(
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
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["logs:GetLogEvents"],
          resources: [adminLogs.logGroupArn],
        }),
      );
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["ssm:GetParameter"],
          resources: [asleep.parameterArn, adminTaskNetwork.parameterArn],
        }),
      );
      deployer.addToPolicy(
        new iam.PolicyStatement({
          actions: ["iam:PassRole"],
          resources: [adminTask.taskRole.roleArn, adminTask.obtainExecutionRole().roleArn],
          conditions: { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } },
        }),
      );
      new CfnOutput(this, "DeployRole", {
        value: deployer.roleArn,
        description: `What GitHub Actions takes on to deploy, from the "${stage.name}" environment.`,
      });
    }
  }
}
