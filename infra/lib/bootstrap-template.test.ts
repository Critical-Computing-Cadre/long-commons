import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDocument } from "yaml";

// The bootstrap made with `cdk bootstrap --qualifier commons --template bootstrap-template.yaml`.
// Its deploy role is what our GitHub deploy role takes on, so its CloudFormation rights decide
// which stacks a deploy from this repository can change: ours, and not Truman's.

const TEMPLATE = path.join(import.meta.dirname, "..", "bootstrap-template.yaml");

/** A stack's ARN as the template's `Fn::Sub` writes it, with CloudFormation's own `${...}`. */
const stackArn = (name: string) =>
  `arn:\${AWS::Partition}:cloudformation:\${AWS::Region}:\${AWS::AccountId}:stack/${name}/*`;
const OURS = [stackArn("commons-*"), stackArn("CDKToolkit-commons")];

type Statement = { Sid?: string; Action: string | string[]; Resource: unknown };

function deployRoleStatements(): Statement[] {
  const document = parseDocument(readFileSync(TEMPLATE, "utf8"));
  // A tag the parser doesn't know (such as `!Sub`) would be read as plain text. Say so instead.
  expect(document.errors).toEqual([]);
  expect(document.warnings).toEqual([]);
  const template = document.toJS() as {
    Resources: Record<string, { Properties: { Policies: { PolicyDocument: unknown }[] } }>;
  };
  const role = template.Resources.DeploymentActionRole;
  if (!role) throw new Error("The template has no DeploymentActionRole.");
  return role.Properties.Policies.flatMap(
    (policy) => (policy.PolicyDocument as { Statement: Statement[] }).Statement,
  );
}

const actionsOf = (s: Statement) => (Array.isArray(s.Action) ? s.Action : [s.Action]);
const resourcesOf = (s: Statement) => (Array.isArray(s.Resource) ? s.Resource : [s.Resource]);
/** A resource as written: a plain string, or the text of a `Fn::Sub`. */
const written = (r: unknown) =>
  typeof r === "string" ? r : ((r as { "Fn::Sub"?: unknown })["Fn::Sub"] ?? JSON.stringify(r));

describe("the bootstrap template", () => {
  it("lets the deploy role change only our stacks and our toolkit stack", () => {
    const cloudFormation = deployRoleStatements().filter((s) =>
      actionsOf(s).some((a) => a.startsWith("cloudformation:")),
    );
    expect(cloudFormation.length).toBeGreaterThan(0);
    for (const statement of cloudFormation) {
      expect(resourcesOf(statement).map(written)).toEqual(OURS);
    }
  });

  it("keeps CloudFormation actions out of statements that name every resource", () => {
    for (const statement of deployRoleStatements()) {
      if (!resourcesOf(statement).includes("*")) continue;
      expect(actionsOf(statement).filter((a) => a.startsWith("cloudformation:"))).toEqual([]);
    }
  });

  it("names its own variant, so a plain `cdk bootstrap` won't overwrite it", () => {
    const template = parseDocument(readFileSync(TEMPLATE, "utf8")).toJS() as {
      Parameters: { BootstrapVariant: { Default: string } };
    };
    expect(template.Parameters.BootstrapVariant.Default).toBe("Long Commons: narrowed deploy role");
  });

  it("still lets the deploy role make, run and remove change sets, and update stacks", () => {
    const allowed = deployRoleStatements().flatMap(actionsOf);
    for (const action of [
      "cloudformation:CreateChangeSet",
      "cloudformation:ExecuteChangeSet",
      "cloudformation:DeleteChangeSet",
      "cloudformation:CreateStack",
      "cloudformation:UpdateStack",
      "cloudformation:DeleteStack",
    ]) {
      expect(allowed).toContain(action);
    }
  });
});
