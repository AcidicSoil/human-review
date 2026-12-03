import { httpFailure, ReviewerError } from "./diagnostics.js";
import { execFile, spawn } from "node:child_process";
import { basename } from "node:path";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";

const exec = promisify(execFile);

export async function discoverLocalProfiles(signal) {
  const { stdout } = await exec("jev-droid", ["models"], { signal, timeout: 10000, maxBuffer: 65536, windowsHide: true });
  const { profiles } = JSON.parse(stdout);
  if (!Array.isArray(profiles)) throw new Error("Invalid local System One inventory");
  return profiles;
}

function localEndpoint(value) {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("System One requires a loopback endpoint");
  return url.origin;
}

async function launchLocalProfile(name) {
  const child = spawn("jev-droid", ["--model", name, "serve"], {
    detached: true, stdio: "ignore", windowsHide: true,
  });
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("spawn", resolve);
  });
  const exited = new Promise(resolve => {
    child.once("exit", resolve);
    child.once("error", resolve);
  });
  child.unref();
  return { async stop(signal) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    // The detached process group belongs to this invocation, not an existing server.
    if (process.platform === "win32") child.kill("SIGTERM");
    else {
      try { process.kill(-child.pid, "SIGTERM"); }
      catch (error) { if (error.code !== "ESRCH") throw error; }
    }
    child.ref();
    let abort;
    try {
      await Promise.race([exited, new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      })]);
    } finally { signal.removeEventListener("abort", abort); child.unref(); }
  } };
}

async function ready(endpoint, signal) {
  try {
    const response = await fetch(endpoint + "/health", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]), redirect: "error",
    });
    return response.ok && (await response.json()).status === "ok";
  } catch { return false; }
}

// Managed adapters may omit the optional OpenAI-style model catalog.
// Trust only the configured identity, and still require an exact response match.
async function resolveDecisionModel(endpoint, profile, signal) {
  const catalog = await fetch(endpoint + "/v1/models", { signal, redirect: "error" });
  if (profile.runtime === "managed" && [404, 405].includes(catalog.status) &&
      typeof profile.model === "string" && profile.model.trim()) return profile.model;
  if (!catalog.ok) throw httpFailure(catalog.status);
  const data = await catalog.json();
  // StartLux 1.1 exposes a named model catalog rather than OpenAI model IDs.
  const ids = Array.isArray(data.data) ? data.data.map(item => item?.id)
    : profile.runtime === "managed" && Array.isArray(data.models) ? data.models.map(item => item?.name) : [];
  const matches = ids.filter(id => typeof id === "string" && (id === profile.model || basename(id) === profile.model));
  if (matches.length !== 1) throw new Error("Local System One model identity mismatch");
  return matches[0];
}

export async function requestLocalSystemOne(profileName, state, questions, signal, {
  discover = discoverLocalProfiles, launch = launchLocalProfile, testSession, beforeLaunch,
} = {}) {
  const profile = (await discover(signal)).find(item => item.name === profileName);
  if (!profile) throw new Error("Unknown local System One profile");
  if (profile.modelPresent === false) throw new Error("Local System One model is not downloaded");
  const endpoint = localEndpoint(profile.endpoint);
  if (testSession) testSession.systemOneEndpoint = endpoint;
  if (!await ready(endpoint, signal)) {
    signal.throwIfAborted();
    if (!profile.autoStart || !["native", "managed"].includes(profile.runtime))
      throw new Error("Local System One backend is not running");
    await beforeLaunch?.(profile, signal);
    signal.throwIfAborted();
    const owned = await launch(profileName);
    if (testSession && owned) (testSession.systemOneOwned ||= []).push(owned);
    while (!await ready(endpoint, signal)) await sleep(400, undefined, { signal });
  } else if (testSession && !testSession.systemOneOwned?.length) testSession.systemOnePreserved = true;
  const model = await resolveDecisionModel(endpoint, profile, signal);
  const response = await fetch(endpoint + "/v1/systemone", {
    method: "POST", signal, redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, state, questions }),
  });
  if (!response.ok) throw httpFailure(response.status);
  const result = await response.json();
  if (result?.model !== model || !result.answers || typeof result.answers !== "object" || Array.isArray(result.answers)) throw new ReviewerError("INVALID_OUTPUT");
  return result;
}

export async function cleanupSystemOneTest(session, signal = AbortSignal.timeout(15000)) {
  if (!session.systemOneOwned?.length) return session.systemOnePreserved
    ? { status: "preserved", detail: "System One server was already running before the test." }
    : { status: "not-loaded", detail: "No test-owned System One process was started." };
  await Promise.all(session.systemOneOwned.map(owned => owned.stop(signal)));
  if (session.systemOneEndpoint && await ready(session.systemOneEndpoint, signal)) {
    return { status: "preserved", detail: "Test-owned process stopped; another server remains available." };
  }
  signal.throwIfAborted();
  return { status: "unloaded", detail: "Test-owned System One process stopped." };
}
