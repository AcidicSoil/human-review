import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import { promisify } from "node:util";

const exec = promisify(execFile);
const MIB = 1024 * 1024;
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
const gpuBudgetMiB = () => positiveSetting("HUMAN_REVIEW_GPU_BUDGET_MIB", 14336);
const gpuHeadroomMiB = () => positiveSetting("HUMAN_REVIEW_GPU_HEADROOM_MIB", 512);
const ramReserveMiB = () => positiveSetting("HUMAN_REVIEW_RAM_RESERVE_MIB", 2048);

function positiveSetting(name, fallback) {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

export class ResourceBusyError extends Error {
  constructor(message, resources) {
    super(message);
    this.name = "ResourceBusyError";
    this.code = "RESOURCE_BUSY";
    this.resources = resources;
  }
}

export function isLocalReviewer(config) {
  if (config.provider === "system-one") return true;
  return ["lmstudio", "ollama", "compatible"].includes(config.provider) &&
    loopback.has(new URL(config.baseUrl).hostname);
}

async function availableRamMiB() {
  if (process.platform === "linux") {
    const info = await fs.readFile("/proc/meminfo", "utf8").catch(() => "");
    const match = /^MemAvailable:\s+(\d+)\s+kB/m.exec(info);
    if (match) return Math.floor(Number(match[1]) / 1024);
  }
  return Math.floor(os.freemem() / MIB);
}

async function gpuMemory(signal) {
  try {
    const { stdout } = await exec("nvidia-smi", [
      "--query-gpu=memory.total,memory.used,memory.free", "--format=csv,noheader,nounits",
    ], { signal, timeout: 4000, maxBuffer: 16384, windowsHide: true });
    const devices = stdout.trim().split(/\r?\n/).map(line => {
      const [totalMiB, usedMiB, freeMiB] = line.split(",").map(value => Number(value.trim()));
      if (![totalMiB, usedMiB, freeMiB].every(Number.isFinite) || totalMiB <= 0 || usedMiB < 0 || freeMiB < 0)
        throw new Error("Invalid GPU memory telemetry");
      return { totalMiB, usedMiB, freeMiB };
    });
    // Without a provider-to-device mapping use the most constrained device.
    return devices.sort((a, b) => Math.min(a.freeMiB, gpuBudgetMiB() - a.usedMiB) - Math.min(b.freeMiB, gpuBudgetMiB() - b.usedMiB))[0];
  } catch (error) {
    signal.throwIfAborted();
    if (error.code === "ENOENT") return null;
    throw new ResourceBusyError("GPU memory telemetry unavailable; waiting before local inference.");
  }
}

async function probeResources(signal) {
  const [availableRam, gpu] = await Promise.all([availableRamMiB(), gpuMemory(signal)]);
  return { availableRamMiB: availableRam, gpu };
}

export async function checkLocalCapacity(config, signal, estimate = {}, probe = probeResources) {
  if (!isLocalReviewer(config)) return;
  signal.throwIfAborted();
  const { availableRamMiB: available, gpu } = await probe(signal);
  signal.throwIfAborted();
  const ramRequiredMiB = Math.ceil(estimate.ramMiB || 0) + ramReserveMiB();
  const resources = { availableRamMiB: available, ramRequiredMiB, gpuTelemetry: gpu ? "available" : "unavailable" };
  if (available < ramRequiredMiB) throw new ResourceBusyError("Insufficient available system memory (" + available + " MiB; need " + ramRequiredMiB + " MiB).", resources);
  if (!gpu) return; // CPU-only or non-NVIDIA host; provider guardrails still apply.
  const budgetMiB = Math.min(gpuBudgetMiB(), gpu.totalMiB);
  const requiredMiB = Math.ceil(estimate.vramMiB || 0) + gpuHeadroomMiB();
  Object.assign(resources, { ...gpu, budgetMiB, requiredMiB });
  if (gpu.usedMiB + requiredMiB > budgetMiB || gpu.freeMiB < requiredMiB)
    throw new ResourceBusyError("GPU capacity unavailable: " + gpu.usedMiB + " MiB used, " + requiredMiB + " MiB required, " + budgetMiB + " MiB budget.", resources);
}
