import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { filesFromZip, zipFiles } from "./zip.ts";

test("a zip made by zipFiles reads back as the same files", () => {
  const files = [
    { path: "plan.yaml", text: "line: norms\n" },
    { path: "residents/helper.yaml", text: "name: helper — ü\n" },
  ];
  expect(filesFromZip(zipFiles(files))).toEqual(files);
});

test("a binary file in a zip is refused, naming it", () => {
  const bytes = zipSync({
    "plan.yaml": new TextEncoder().encode("x: 1\n"),
    "logo.png": new Uint8Array([0x89, 0xff, 0xfe, 0x00]),
  });
  expect(() => filesFromZip(bytes)).toThrow("logo.png isn't a text file.");
});

test("a zip's folders and the files a Mac adds are left out", () => {
  const bytes = zipSync({
    "norms/": new Uint8Array(),
    "norms/plan.yaml": new TextEncoder().encode("x: 1\n"),
    "__MACOSX/norms/._plan.yaml": new Uint8Array([0xff, 0xfe]),
    "norms/.DS_Store": new Uint8Array([0xff, 0x00]),
  });
  expect(filesFromZip(bytes)).toEqual([{ path: "norms/plan.yaml", text: "x: 1\n" }]);
});
