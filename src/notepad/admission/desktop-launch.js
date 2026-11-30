import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { serverPath } from "../../paths.js";

const exec = promisify(execFile);
const source = fileURLToPath(new URL("./desktop/", import.meta.url));

export async function launchWidget(scope) {
  const wsl = process.platform === "linux" && !!process.env.WSL_DISTRO_NAME;
  if (process.platform !== "win32" && !wsl) throw new Error("The native widget requires Windows or WSL.");
  const dotnet = wsl ? "dotnet.exe" : "dotnet";
  const windowsPath = async file => wsl ? (await exec("wslpath", ["-w", file])).stdout.trim() : file;
  const project = await windowsPath(path.join(source, "ReviewWidget.csproj"));
  try {
    await exec(dotnet, ["build", project, "--nologo", "--configuration", "Release"], { timeout: 120000, windowsHide: true });
  } catch (error) {
    throw new Error("Could not build the Windows widget. Install the .NET 9 SDK and WebView2 runtime. Close any running widget before rebuilding. " + (error.stderr || error.stdout || error.message));
  }
  const dll = await windowsPath(path.join(source, "bin", "Release", "net9.0-windows", "ReviewWidget.dll"));
  const state = await windowsPath(serverPath());
  const child = spawn(dotnet, [dll, state, scope], { detached: true, stdio: "ignore", windowsHide: true });
  await new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  child.unref();
}
