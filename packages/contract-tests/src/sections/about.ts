import { CONTRACT_VERSION } from "@long-commons/contract";
import { describe, expect, test } from "vitest";
import { type MakePlatform, setUp } from "../suite.ts";

export function aboutSection(make: MakePlatform): void {
  describe("about", () => {
    test("it says which contract and which doors", async () => {
      const { client } = await setUp(make);
      const about = await client.about();
      expect(about.contract).toBe(CONTRACT_VERSION);
      expect(about.doors).toMatchObject({ worlds: true, seats: true, record: true });
    });
  });
}
