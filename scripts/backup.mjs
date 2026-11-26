import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

function finished(process, name) {
  return new Promise((resolve, reject) => {
    process.once("error", reject);
    process.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${name} falló (${code})`)));
  });
}

const verifyIndex = process.argv.indexOf("--verify-restore");
const existing = verifyIndex === -1 ? undefined : process.argv[verifyIndex + 1];
if (existing && !/^devpulse(?:-auto)?-[0-9TZ-]+\.dump$/.test(basename(existing))) {
  throw new Error("Indica un archivo .dump de DevPulse para verificar.");
}
const prefix = process.argv.includes("--scheduled") ? "devpulse-auto" : "devpulse";
const target = existing ? resolve(existing) : join("backups", `${prefix}-${new Date().toISOString().replace(/[:.]/g, "-")}.dump`);
if (!existing) {
  await mkdir("backups", { recursive: true, mode: 0o700 });
  const partial = `${target}.${randomBytes(6).toString("hex")}.partial`;
  const file = createWriteStream(partial, { flags: "wx", mode: 0o600 });
  let owned = false;
  file.once("open", () => { owned = true; });
  try {
    const dump = spawn("docker", ["compose", "exec", "-T", "db", "pg_dump", "-U", "devpulse", "-d", "devpulse", "-Fc"],
      { stdio: ["ignore", "pipe", "inherit"] });
    await Promise.all([finished(dump, "pg_dump"), pipeline(dump.stdout, file)]);
    const verify = spawn("docker", ["compose", "exec", "-T", "db", "sh", "-c",
      'tmp=$(mktemp) || exit 1; trap \'rm -f "$tmp"\' EXIT; cat > "$tmp" && pg_restore --list "$tmp"'],
      { stdio: ["pipe", "ignore", "inherit"] });
    await Promise.all([finished(verify, "pg_restore --list"), pipeline(createReadStream(partial), verify.stdin)]);
    await rename(partial, target);
    console.log(`Respaldo creado y catálogo verificado: ${target} (${(await stat(target)).size} bytes).`);
  } catch (error) {
    file.destroy();
    if (owned) await unlink(partial).catch(() => undefined);
    throw error;
  }
}

if (verifyIndex !== -1) {
  await stat(target);
  const database = `devpulse_backup_test_${randomBytes(8).toString("hex")}`;
  const command = [
    'tmp=$(mktemp) || exit 1',
    'cleanup() { rm -f "$tmp"; dropdb -U devpulse --if-exists "$1"; }',
    'cat > "$tmp" || { rm -f "$tmp"; exit 1; }',
    'createdb -U devpulse "$1" || { rm -f "$tmp"; exit 1; }',
    'trap \'cleanup "$1"\' EXIT',
    'pg_restore -U devpulse --exit-on-error --no-owner -d "$1" "$tmp" || exit 1',
    'psql -U devpulse -d "$1" -v ON_ERROR_STOP=1 -q -c "select (select count(*) from telemetry_event), (select count(*) from alert_rule), (select count(*) from audit_entry), (select count(*) from local_access), (select count(*) from ingest_credential)" >/dev/null',
  ].join("\n");
  const restore = spawn("docker", ["compose", "exec", "-T", "db", "sh", "-c", command, "restore", database],
    { stdio: ["pipe", "inherit", "inherit"] });
  await Promise.all([finished(restore, "Restauración de prueba"), pipeline(createReadStream(target), restore.stdin)]);
  console.log("Restauración comprobada en una base temporal; la base de trabajo no se modificó.");
}
