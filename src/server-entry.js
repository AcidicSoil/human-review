import { start } from "./server.js";
import { flushReviewTracing } from "./notepad/admission/tracing.js";
import { idleShutdownMs, logServerLifecycle } from "./server-lifecycle.js";

function errorDetails(error) {
  const safe = value => typeof value === "string" && /^[A-Za-z0-9_]+$/.test(value) ? value : undefined;
  return { errorName: safe(error?.name), errorCode: safe(error?.code) };
}

process.on("uncaughtExceptionMonitor", (error, origin) => {
  logServerLifecycle("crash", { origin, ...errorDetails(error) });
});
process.on("exit", code => logServerLifecycle("exit", { code }));
let exiting = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    if (exiting) return;
    exiting = true;
    logServerLifecycle("signal", { signal });
    await flushReviewTracing();
    process.exit(0);
  });
}

if (process.platform !== "win32") process.on("SIGHUP", () => logServerLifecycle("signal", { signal: "SIGHUP", action: "ignored" }));

const port = Number(process.env.HUMAN_REVIEW_PORT || 0);
try {
  const app = await start(port);
  logServerLifecycle("started", { port: app.port, idleShutdownMs: idleShutdownMs() });
} catch (err) {
  // Another server already owns this state directory.
  if (err?.code === "EALREADY") process.exit(0);
  logServerLifecycle("startup-failed", errorDetails(err));
  process.exit(1);
}
