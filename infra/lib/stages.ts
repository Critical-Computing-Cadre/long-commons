/** Each place the Long Commons runs, and what differs between them. Nothing here is a secret. */
export interface Stage {
  /** Used in every resource's name. */
  name: "staging" | "production";
  account: string;
  region: string;
  /**
   * Whether real participants' data can be here. It decides what happens to data if something is
   * removed, so that can't be forgotten: with this on, the database is kept.
   */
  holdsRealData: boolean;
  /** Named so nothing has to ask AWS at build time. */
  availabilityZones: string[];
  /** The database's size. A small one has twice the memory of a micro. */
  databaseSize: "micro" | "small";
  databaseStorageGb: number;
  /** Automatic database backups, for recovering from a failure. */
  backupDays: number;
  /** The most runs one runs worker holds at once (COMMONS_MAX_RUNS). */
  maxRuns: number;
  /** CPU in 1024ths of a CPU, and memory in MB, in combinations Fargate offers. */
  appCpu: number;
  appMemoryMb: number;
  workerCpu: number;
  workerMemoryMb: number;
  runsCpu: number;
  runsMemoryMb: number;
  /** Where Truman is, for the Long Commons to reach it. */
  trumanUrl?: string;
  /** What a host's model costs, in dollars per million tokens. Production only. */
  hostPrices?: Record<string, { input: number; output: number }>;
  /** Names of Secrets Manager secrets, made by hand, that hold a host's keys. Production only. */
  hostKeySecrets?: { anthropic: string };
  /** Dollars a month, for the budget alert. Production only. */
  monthlyBudget?: number;
  /** Addresses other than the one CloudFront gives out (the same shape as Truman's). */
  domains?:
    | { names: [string, ...string[]]; certificateArn: string }
    | { names: [string, ...string[]]; hostedZone: { id: string; name: string } };
  /**
   * The GitHub repository whose Actions may deploy this stage. GitHub names a repository to AWS
   * with its permanent numbers as well as its names, so a renamed repository, or another made
   * later with the same name, isn't taken for this one.
   */
  deployFrom?: { owner: string; ownerId: number; name: string; repositoryId: number };
}

/** Where this code lives. Only its Actions may deploy. */
const REPOSITORY = {
  owner: "Critical-Computing-Cadre",
  ownerId: 83366217,
  name: "long-commons",
  repositoryId: 1476220430,
};

/**
 * The connections each database size lets the Long Commons open: RDS's `max_connections`, less the
 * 5 it keeps for administrators. These are the same databases Truman uses (micro 79, small 181).
 */
export const DATABASE_CONNECTION_LIMITS = { micro: 74, small: 176 } as const;

/**
 * The most database connections a stage could have open at once, with a deploy running:
 * - 2 × 10: two app containers, each with a pool of 10, while a deploy replaces them;
 * - 10: the worker's pool;
 * - 5 + 3 × maxRuns: the runs worker's own 5, and 3 for each run it holds (a pool of 2, and the
 *   connection that keeps the job's lock);
 * - 10: the database update, which runs during a deploy;
 * - 10: an admin task.
 */
export function mostDatabaseConnections(stage: Stage): number {
  return 2 * 10 + 10 + (5 + 3 * stage.maxRuns) + 10 + 10;
}

export const STAGES: Record<"staging" | "production", Stage> = {
  // No real participants. Everything here can be deleted.
  staging: {
    name: "staging",
    account: "966038456825",
    region: "us-east-1",
    holdsRealData: false,
    availabilityZones: ["us-east-1a", "us-east-1b"],
    databaseSize: "micro",
    databaseStorageGb: 20,
    backupDays: 7,
    maxRuns: 6,
    appCpu: 512,
    appMemoryMb: 1024,
    workerCpu: 1024,
    workerMemoryMb: 2048,
    runsCpu: 512,
    runsMemoryMb: 1024,
    // The Address output of the truman3-staging stack.
    trumanUrl: "https://d2p2brl7b5n1g9.cloudfront.net",
    // Seahaven's domain is still to come, so there is no `domains` yet.
    deployFrom: REPOSITORY,
  },
  // Real participants, so what holds their data is kept, even if the stack is removed.
  production: {
    name: "production",
    account: "935902555319",
    region: "us-east-1",
    holdsRealData: true,
    availabilityZones: ["us-east-1a", "us-east-1b"],
    databaseSize: "small",
    databaseStorageGb: 20,
    backupDays: 30,
    maxRuns: 20,
    appCpu: 512,
    appMemoryMb: 1024,
    workerCpu: 1024,
    workerMemoryMb: 2048,
    runsCpu: 512,
    runsMemoryMb: 1024,
    trumanUrl: "https://app.truman-research.org",
    hostPrices: {
      "claude-haiku-5-5": { input: 0.5, output: 2.5 },
      "claude-sonnet-5-5": { input: 2, output: 10 },
    },
    // Made by hand in this account and region. The key itself is never in the repo.
    hostKeySecrets: { anthropic: "commons-production/anthropic-api-key" },
    monthlyBudget: 75,
    // Seahaven's domain is still to come, so there is no `domains` yet.
    deployFrom: REPOSITORY,
  },
};
