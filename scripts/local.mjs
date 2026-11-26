import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const directory = new URL("../", import.meta.url);
process.chdir(fileURLToPath(directory));
if (!existsSync(".env")) {
  const dbPassword = randomBytes(32).toString("hex");
  writeFileSync(".env", [
    `POSTGRES_PASSWORD=${dbPassword}`, `DATABASE_URL=postgresql://devpulse:${dbPassword}@127.0.0.1:55432/devpulse`,
    `BETTER_AUTH_SECRET=${randomBytes(32).toString("hex")}`, "BETTER_AUTH_URL=http://localhost:5178",
    "HOST=127.0.0.1", "PORT=5178", "TELEMETRY_RETENTION_DAYS=90", "",
  ].join("\n"), { flag: "wx", mode: 0o600 });
}
process.loadEnvFile(".env");
const env = process.env;
const local = new Set(["localhost", "127.0.0.1", "[::1]"]);
const address = new URL(env.BETTER_AUTH_URL ?? "http://localhost:5178");
const database = new URL(env.DATABASE_URL ?? "");
if (address.protocol !== "http:" || !local.has(address.hostname) || !local.has(database.hostname) ||
    address.origin !== env.BETTER_AUTH_URL || env.NODE_ENV === "production" || database.pathname !== "/devpulse" ||
    database.port !== "55432" || database.username !== "devpulse") {
  throw new Error("El arranque local requiere origen HTTP y PostgreSQL de loopback, con NODE_ENV distinto de production.");
}
if (!process.env.npm_execpath) throw new Error("Ejecuta npm run local.");
const port = Number(address.port || 80);
const serverEnv = { ...env, PORT: String(port), HOST: address.hostname === "[::1]" ? "::1" : "127.0.0.1" };
const n = (name, fallback, max) => {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > max) throw new Error(`${name} fuera de rango.`);
  return value;
};
const interval = n("LOCAL_BACKUP_INTERVAL_HOURS", 24, 168) * 3600_000;
const keep = n("LOCAL_BACKUP_KEEP", 7, 100);

function launch(command, args, options = {}) {
  const child = spawn(command, args, { stdio: "inherit", ...options });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => code === 0 || signal ? resolve() : reject(new Error(`${args[0]} terminó con código ${code}`)));
  });
  return { child, done };
}
const run = (command, args) => launch(command, args).done;
async function available() {
  try {
    const result = await fetch(`${address.origin}/api/ready`, { signal: AbortSignal.timeout(1500) });
    return result.ok && (await result.json()).status === "ready";
  } catch { return false; }
}
// No tomar control de otro proceso que ya ocupe el puerto.
if (await available()) throw new Error(`Ya hay una instancia disponible en ${address.origin}.`);
await run("docker", ["compose", "up", "-d", "--wait", "db"]);
await run(process.execPath, [env.npm_execpath, "run", "db:migrate"]);
if (process.argv.includes("--demo")) {
  await run(process.execPath, [env.npm_execpath, "run", "account:admin", "--", "--demo"]);
  await run(process.execPath, [env.npm_execpath, "run", "demo:alerts"]);
}
await run(process.execPath, [env.npm_execpath, "run", "build"]);

const { child, done } = launch(process.execPath, ["server/dist/index.js"], { env: serverEnv });
let exited = false;
let stopping = false;
void done.catch(() => undefined).finally(() => { exited = true; });
function stop() {
  stopping = true;
  child.kill();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
for (let attempt = 0; attempt < 40 && !exited; attempt++) {
  if (await available()) break;
  await delay(250);
}
if (exited || !(await available())) {
  child.kill();
  throw new Error(`DevPulse no pasó la comprobación de disponibilidad en ${address.origin}.`);
}
console.log(`DevPulse listo: ${address.origin}`);

async function scheduledFiles() {
  const entries = await readdir("backups", { withFileTypes: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return entries.filter((entry) => entry.isFile() && /^devpulse-auto-[0-9TZ-]+\.dump$/.test(entry.name))
    .map((entry) => join("backups", entry.name)).sort().reverse();
}
let backupRunning = false;
async function backupTick() {
  if (backupRunning || exited) return;
  backupRunning = true;
  try {
    const [latest] = await scheduledFiles();
    if (!latest || Date.now() - (await stat(latest)).mtimeMs >= interval) {
      await run(process.execPath, ["scripts/backup.mjs", "--scheduled"]);
    }
    // Nunca toca archivos manuales ni rutas fuera de backups/.
    for (const file of (await scheduledFiles()).slice(keep)) await unlink(file);
  } catch { console.error("No se pudo completar el respaldo automático. Se volverá a intentar."); }
  finally { backupRunning = false; }
}
void backupTick();
const timer = setInterval(() => void backupTick(), 60_000);
timer.unref();
try { await done; } catch (error) {
  if (!stopping) throw error;
} finally { clearInterval(timer); }
