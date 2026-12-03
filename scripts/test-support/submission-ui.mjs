import { buildSync } from "esbuild";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../../src", import.meta.url));
const bundle = buildSync({
  entryPoints: [src + "/notepad/ui/submission-review.jsx"],
  alias: { "@": src },
  bundle: true, write: false, format: "iife", platform: "browser", jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
}).outputFiles[0].text;

export function mountSubmissionUI(win) {
  // JSDOM has no layout engine. Supply the platform APIs used by Base UI.
  win.matchMedia ??= query => ({ media: query, matches: false, addEventListener() {}, removeEventListener() {} });
  win.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  win.eval(bundle);
}
