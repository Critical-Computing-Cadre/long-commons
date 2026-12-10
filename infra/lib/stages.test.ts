import { describe, expect, it } from "vitest";
import { DATABASE_CONNECTION_LIMITS, mostDatabaseConnections, STAGES } from "./stages.ts";

describe("stages", () => {
  it("keeps each stage within its database's connection limit", () => {
    for (const stage of Object.values(STAGES)) {
      expect(mostDatabaseConnections(stage)).toBeLessThanOrEqual(
        DATABASE_CONNECTION_LIMITS[stage.databaseSize],
      );
    }
  });

  it("counts 115 connections for production and 73 for staging", () => {
    expect(mostDatabaseConnections(STAGES.production)).toBe(115);
    expect(mostDatabaseConnections(STAGES.staging)).toBe(73);
  });

  it("gives staging no host prices, host key or budget", () => {
    expect(STAGES.staging.hostPrices).toBeUndefined();
    expect(STAGES.staging.hostKeySecrets).toBeUndefined();
    expect(STAGES.staging.monthlyBudget).toBeUndefined();
  });

  it("gives production the host prices, host key and budget", () => {
    expect(STAGES.production.hostPrices).toEqual({
      "claude-haiku-5-5": { input: 0.5, output: 2.5 },
      "claude-sonnet-5-5": { input: 2, output: 10 },
    });
    expect(STAGES.production.hostKeySecrets).toEqual({
      anthropic: "commons-production/anthropic-api-key",
    });
    expect(STAGES.production.monthlyBudget).toBe(75);
  });

  it("names each stage by its key", () => {
    for (const [key, stage] of Object.entries(STAGES)) expect(stage.name).toBe(key);
  });

  it("holds real data only in production", () => {
    expect(STAGES.production.holdsRealData).toBe(true);
    expect(STAGES.staging.holdsRealData).toBe(false);
  });

  it("deploys both stages from this repository", () => {
    for (const stage of Object.values(STAGES)) {
      expect(stage.deployFrom).toEqual({
        owner: "Critical-Computing-Cadre",
        ownerId: 83366217,
        name: "long-commons",
        repositoryId: 1476220430,
      });
    }
  });
});
