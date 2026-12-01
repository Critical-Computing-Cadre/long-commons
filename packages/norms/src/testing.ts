import { RulesFile } from "./rules.ts";

/** For tests: rules with a little of everything. */
export const RULES = RulesFile.parse({
  name: "test",
  version: 1,
  start: { belief: 0.5 },
  memory: 0,
  norm: { form: "linear" },
  mix: { troll: 0.1, samaritan: 0.2 },
  followers: {
    offend: { dist: "normal", mean: 0.4, sd: 0.15 },
    object: { dist: "uniform", lo: 0.3, hi: 0.9 },
  },
  written: 0.5,
});
