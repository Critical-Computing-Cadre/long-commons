// What `cdk synth` and `cdk deploy` run. With --no-lookups it asks AWS nothing: Truman's network
// comes from cdk.context.json.
import path from "node:path";
import { App, DefaultStackSynthesizer } from "aws-cdk-lib";
import { CommonsStack } from "../lib/commons-stack.ts";
import { STAGES } from "../lib/stages.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const app = new App();

const stageName = (app.node.tryGetContext("stage") as string | undefined) ?? "staging";
const stage = Object.hasOwn(STAGES, stageName)
  ? STAGES[stageName as keyof typeof STAGES]
  : undefined;
if (!stage) {
  throw new Error(`There's no stage called "${stageName}". See infra/lib/stages.ts.`);
}

new CommonsStack(app, `commons-${stage.name}`, {
  env: { account: stage.account, region: stage.region },
  // Bootstrapped with `cdk bootstrap --qualifier commons`, apart from Truman's.
  synthesizer: new DefaultStackSynthesizer({ qualifier: "commons" }),
  stage,
  imageDirectory: ROOT,
});
