import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

export const notepadClient = buildSync({
  entryPoints: [fileURLToPath(new URL("../../src/notepad/client.js", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
}).outputFiles[0].text;
