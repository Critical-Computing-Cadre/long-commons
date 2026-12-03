import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describePlace } from "./contract.ts";
import { folderPlace } from "./folder.ts";

describePlace("a folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "place-"));
  const dir = join(root, "run");
  return {
    place: folderPlace(dir),
    another: () => folderPlace(dir),
    done: () => rm(root, { recursive: true, force: true }),
  };
});
