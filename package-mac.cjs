const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { name, productName, version } = require("./package.json");

const here = __dirname;
const electron = path.resolve(process.env.ELECTRON_DIST ||
  path.join(here, "node_modules/electron/dist/Electron.app"));
const outputDirectory = path.join(here, "build");
const destination = path.join(outputDirectory, productName + ".app");
const temporary = path.join(outputDirectory, "." + productName + "-" + process.pid + ".app");

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.status !== 0) throw result.error || new Error(command + " failed");
}

if (!fs.existsSync(electron)) throw new Error("Set ELECTRON_DIST to the verified Electron.app from the matching release.");
fs.mkdirSync(outputDirectory, { recursive: true });
try {
  run("/usr/bin/ditto", [electron, temporary]);
  const contents = path.join(temporary, "Contents");
  const info = path.join(contents, "Info.plist");
  run("/usr/bin/plutil", ["-replace", "CFBundleName", "-string", productName, info]);
  run("/usr/bin/plutil", ["-replace", "CFBundleDisplayName", "-string", productName, info]);
  run("/usr/bin/plutil", ["-replace", "CFBundleIdentifier", "-string", "local.mac-agent-relay", info]);
  run("/usr/bin/plutil", ["-replace", "CFBundleShortVersionString", "-string", version, info]);
  run("/usr/bin/plutil", ["-replace", "CFBundleVersion", "-string", version, info]);
  const appDirectory = path.join(contents, "Resources", "app");
  fs.mkdirSync(appDirectory);
  for (const name of ["dist", "ui"]) fs.cpSync(path.join(here, name), path.join(appDirectory, name), { recursive: true });
  fs.writeFileSync(path.join(appDirectory, "package.json"), JSON.stringify({
    name, productName, version, main: "dist/main.js",
  }));
  if (fs.existsSync(path.join(here, "ui", "relay.icns"))) {
    fs.copyFileSync(path.join(here, "ui", "relay.icns"), path.join(contents, "Resources", "relay.icns"));
    run("/usr/bin/plutil", ["-replace", "CFBundleIconFile", "-string", "relay.icns", info]);
  }
  run("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", temporary]);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", temporary]);
  const backup = path.join(outputDirectory, ".previous-" + process.pid + ".app");
  if (fs.existsSync(destination)) fs.renameSync(destination, backup);
  try { fs.renameSync(temporary, destination); }
  catch (error) {
    if (fs.existsSync(backup)) fs.renameSync(backup, destination);
    throw error;
  }
  fs.rmSync(backup, { force: true, recursive: true });
  console.log(destination);
} finally {
  fs.rmSync(temporary, { force: true, recursive: true });
}
