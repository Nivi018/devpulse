import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { AuditEntry, LocalAccount, OperationsOverview, Role, ServiceToken } from "@devpulse/domain/operations";
import { hashPassword } from "better-auth/crypto";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

const password = z.string().min(12).max(128);
const role = z.enum(["admin", "viewer"]);
export const accountInput = z.strictObject({ email: z.email().max(254).transform((s) => s.toLowerCase()),
  name: z.string().trim().min(1).max(100), password, role });
export const accessInput = z.strictObject({ role, enabled: z.boolean(), password: password.optional() });
export class Conflict extends Error {}

const accountColumns = `u.id, u.email, u.name, coalesce(a.role, 'viewer') as role, coalesce(a.enabled, true) as enabled`;
const credentialColumns = `service, digest is not null as active, updated_at as "updatedAt"`;
const digest = (token: string) => createHash("sha256").update(token).digest();

export async function transact<T>(pool: Pool, operation: (conn: PoolClient) => Promise<T>) {
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    const value = await operation(conn);
    await conn.query("commit");
    return value;
  } catch (error) {
    await conn.query("rollback");
    throw error;
  } finally { conn.release(); }
}

export async function audit(conn: Pick<PoolClient, "query">, actor: string, action: string, target: string) {
  await conn.query("insert into audit_entry (actor, action, target) values ($1, $2, $3)", [actor, action, target]);
}

export function createOperations(pool: Pool, legacyServices: Record<string, string> = {}) {
  async function account(userId: string) {
    return (await pool.query<LocalAccount>(`select ${accountColumns} from "user" u
      left join local_access a on a.user_id = u.id where u.id = $1`, [userId])).rows[0];
  }

  return {
    account,
    async overview(): Promise<OperationsOverview> {
      const [accounts, tokens, logs] = await Promise.all([
        pool.query<LocalAccount>(`select ${accountColumns} from "user" u left join local_access a on a.user_id = u.id order by u.email`),
        pool.query<ServiceToken>(`select ${credentialColumns} from ingest_credential order by service`),
        pool.query<AuditEntry>("select id, actor, action, target, at from audit_entry order by at desc, id desc limit 100"),
      ]);
      const managed = new Set(tokens.rows.map((token) => token.service));
      const inherited = Object.keys(legacyServices).filter((service) => !managed.has(service))
        .map((service) => ({ service, active: true, updatedAt: "" }));
      return { accounts: accounts.rows, tokens: [...tokens.rows, ...inherited], audit: logs.rows };
    },
    async createAccount(actor: string, input: z.infer<typeof accountInput>) {
      const hash = await hashPassword(input.password);
      return transact(pool, async (conn) => {
        const id = randomUUID();
        const inserted = await conn.query(`insert into "user" (id, email, name) values ($1, $2, $3)
          on conflict (email) do nothing`, [id, input.email, input.name]);
        if (!inserted.rowCount) throw new Conflict("account_exists");
        await conn.query(`insert into account (id, user_id, account_id, provider_id, password, updated_at)
          values ($1, $2, $2, 'credential', $3, now())`, [randomUUID(), id, hash]);
        await conn.query("insert into local_access (user_id, role) values ($1, $2)", [id, input.role]);
        await audit(conn, actor, "account.create", input.email);
        return { id, email: input.email, name: input.name, role: input.role, enabled: true };
      });
    },
    async editAccount(actor: string, id: string, input: z.infer<typeof accessInput>) {
      const hash = input.password ? await hashPassword(input.password) : null;
      return transact(pool, async (conn) => {
        // Serializa cambios de permisos para impedir dejar la instalación sin administrador.
        await conn.query("select pg_advisory_xact_lock(71211403)");
        const existing = (await conn.query<LocalAccount>(`select ${accountColumns} from "user" u
          left join local_access a on a.user_id = u.id where u.id = $1`, [id])).rows[0];
        if (!existing) return undefined;
        if (existing.email === actor && (!input.enabled || input.role !== "admin" || hash)) {
          throw new Conflict("cannot_edit_own_access");
        }
        if (existing.role === "admin" && existing.enabled && (!input.enabled || input.role !== "admin")) {
          const others = await conn.query("select 1 from local_access where role = 'admin' and enabled and user_id <> $1 limit 1", [id]);
          if (!others.rowCount) throw new Conflict("last_admin");
        }
        await conn.query(`insert into local_access (user_id, role, enabled) values ($1, $2, $3)
          on conflict (user_id) do update set role = excluded.role, enabled = excluded.enabled`, [id, input.role, input.enabled]);
        if (hash) {
          await conn.query(`update account set password = $2, updated_at = now()
            where user_id = $1 and provider_id = 'credential'`, [id, hash]);
        }
        if (hash || !input.enabled || existing.role !== input.role) {
          await conn.query("delete from session where user_id = $1", [id]);
        }
        await audit(conn, actor, hash ? "account.reset_access" : "account.update", existing.email);
        return { ...existing, role: input.role, enabled: input.enabled };
      });
    },
    async manageToken(actor: string, service: string, action: "create" | "rotate" | "revoke") {
      const token = action === "revoke" ? null : randomBytes(32).toString("hex");
      return transact(pool, async (conn) => {
        await conn.query("select pg_advisory_xact_lock(71211404)");
        const stored = (await conn.query<{ active: boolean }>("select digest is not null as active from ingest_credential where service = $1", [service])).rows[0];
        const active = stored?.active ?? Object.hasOwn(legacyServices, service);
        if ((action === "create") === active) throw new Conflict(active ? "token_exists" : "token_not_active");
        const { rows } = await conn.query<ServiceToken>(`
          insert into ingest_credential (service, digest) values ($1, $2)
          on conflict (service) do update set digest = excluded.digest, updated_at = now()
          returning ${credentialColumns}
        `, [service, token ? digest(token).toString("hex") : null]);
        await audit(conn, actor, `token.${action}`, service);
        return { credential: rows[0], token };
      });
    },
    async verifyToken(service: string, token: string): Promise<boolean | undefined> {
      const { rows } = await pool.query<{ digest: string | null }>("select digest from ingest_credential where service = $1", [service]);
      if (!rows.length) return undefined; // Solo en ausencia de fila se permite la configuración antigua.
      return Boolean(rows[0].digest && timingSafeEqual(digest(token), Buffer.from(rows[0].digest, "hex")));
    },
  };
}

export type Operations = ReturnType<typeof createOperations>;
export async function bootstrapAdmin(pool: Pool, email: string): Promise<Role> {
  return transact<Role>(pool, async (conn) => {
    await conn.query("select pg_advisory_xact_lock(71211403)");
    const existing = await conn.query<{ id: string; role: Role; enabled: boolean }>(
      `select ${accountColumns} from "user" u left join local_access a on a.user_id = u.id where u.email = $1`, [email]);
    const account = existing.rows[0];
    if (!account) throw new Error("No existe una cuenta con ese correo.");
    if (account.role === "admin" && account.enabled) return "admin";
    const admins = await conn.query("select 1 from local_access where role = 'admin' and enabled limit 1");
    if (admins.rowCount) throw new Error("Ya existe un administrador activo. Usa el panel para gestionar otras cuentas.");
    await conn.query(`insert into local_access (user_id, role, enabled) values ($1, 'admin', true)
      on conflict (user_id) do update set role = 'admin', enabled = true`, [account.id]);
    await audit(conn, "local-cli", "account.bootstrap_admin", email);
    return "admin";
  });
}
