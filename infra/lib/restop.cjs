// Runs inside AWS Lambda when RDS says the database has started. RDS starts a stopped database
// again by itself after 7 days. While the stage is asleep, this stops it again. A wake sets the
// stage to "waking" before it starts the database, so a wake's start is left alone.
//
// It's a .cjs file handed to Lambda as it is, so it uses only what Lambda's Node already has.

/**
 * The work itself, apart from AWS's own library so a test can run it. `aws` has `getParameter`
 * and `stopDBInstance`, each taking what the AWS command of that name takes.
 */
exports.restop = async (_event, aws, { parameter, database }, log = console.log) => {
  let state = "awake";
  try {
    const found = await aws.getParameter({ Name: parameter });
    state = found.Parameter?.Value ?? "awake";
  } catch (error) {
    // A missing parameter is a stage that has never slept.
    if (error?.name !== "ParameterNotFound") {
      throw error;
    }
  }
  if (state !== "asleep") {
    return;
  }
  await aws.stopDBInstance({ DBInstanceIdentifier: database });
  log(`Stopped ${database} again: it's asleep.`);
};

exports.handler = (event) => {
  const { SSMClient, GetParameterCommand } = require("@aws-sdk/client-ssm");
  const { RDSClient, StopDBInstanceCommand } = require("@aws-sdk/client-rds");
  const ssm = new SSMClient({});
  const rds = new RDSClient({});
  return exports.restop(
    event,
    {
      getParameter: (input) => ssm.send(new GetParameterCommand(input)),
      stopDBInstance: (input) => rds.send(new StopDBInstanceCommand(input)),
    },
    { parameter: process.env.PARAMETER, database: process.env.DATABASE },
  );
};
