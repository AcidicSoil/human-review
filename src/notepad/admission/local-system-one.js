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
  child.unref();
}

async function ready(endpoint, signal) {
  try {
    const response = await fetch(endpoint + "/health", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]), redirect: "error",
    });
    return response.ok && (await response.json()).status === "ok";
  } catch { return false; }
}

export async function requestLocalSystemOne(profileName, state, questions, signal, {
  discover = discoverLocalProfiles, launch = launchLocalProfile,
} = {}) {
  const profile = (await discover(signal)).find(item => item.name === profileName);
  if (!profile) throw new Error("Unknown local System One profile");
  if (profile.modelPresent === false) throw new Error("Local System One model is not downloaded");
  const endpoint = localEndpoint(profile.endpoint);
  if (!await ready(endpoint, signal)) {
    signal.throwIfAborted();
    if (!profile.autoStart || !["native", "managed"].includes(profile.runtime))
      throw new Error("Local System One backend is not running");
    await launch(profileName);
    while (!await ready(endpoint, signal)) await sleep(400, undefined, { signal });
  }
  const catalog = await fetch(endpoint + "/v1/models", { signal, redirect: "error" });
  if (!catalog.ok) throw new Error("Local System One model discovery failed (" + catalog.status + ")");
  const data = (await catalog.json()).data;
  const matches = Array.isArray(data) ? data.filter(item => typeof item.id === "string" &&
    (item.id === profile.model || basename(item.id) === profile.model)) : [];
  if (matches.length !== 1) throw new Error("Local System One model identity mismatch");
  const model = matches[0].id;
  const response = await fetch(endpoint + "/v1/systemone", {
    method: "POST", signal, redirect: "error",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, state, questions }),
  });
  if (!response.ok) throw new Error("Local System One request failed (" + response.status + ")");
  const result = await response.json();
  if (result.model !== model) throw new Error("Local System One response model mismatch");
  return result;
}
