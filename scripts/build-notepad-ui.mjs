import { build } from "esbuild";
import { execFileSync } from "node:child_process";

await build({
  entryPoints: ["src/notepad/ui/model-picker.jsx"],
  outfile: "src/notepad/model-picker.bundle.js",
  alias: { "@": "./src" },
  bundle: true, format: "iife", platform: "browser", jsx: "automatic", minify: true,
  target: ["chrome120", "edge120", "firefox121", "safari17"],
  define: { "process.env.NODE_ENV": '"production"' },
});
execFileSync("pnpm", ["exec", "tailwindcss", "-i", "src/notepad/uiable.css", "-o", "src/notepad/uiable.bundle.css", "--minify"], { stdio: "inherit" });
