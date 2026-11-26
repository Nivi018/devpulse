import type { LocalAccount, OperationsOverview } from "@devpulse/domain/operations";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Shield } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTime } from "@/lib/report-format";

const errors: Record<string, string> = {
  account_exists: "Ya existe una cuenta con ese correo.",
  last_admin: "Debe quedar al menos un administrador activo.",
  cannot_edit_own_access: "No puedes cambiar tu propio acceso desde aquí.",
  token_exists: "El servicio ya tiene un token activo.",
  token_not_active: "El servicio no tiene un token activo.",
  forbidden: "No tienes permiso para realizar esta acción.",
};
const actions: Record<string, string> = {
  "account.create": "Cuenta creada", "account.update": "Acceso actualizado",
  "account.reset_access": "Contraseña restablecida", "account.bootstrap_admin": "Administrador inicial",
  "token.create": "Token creado", "token.rotate": "Token rotado", "token.revoke": "Token revocado",
  "rule.create": "Regla creada", "rule.update": "Regla actualizada", "alert.acknowledge": "Alerta reconocida",
};
const roleName = { admin: "Administrador", viewer: "Lector" };

export function OperationsPanel({ account }: { account: LocalAccount }) {
  const cache = useQueryClient();
  const [form, setForm] = useState<LocalAccount | "new" | null>(null);
  const [token, setToken] = useState<{ service: string; value: string } | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ service: string; action: "rotate" | "revoke" } | null>(null);
  const query = useQuery({
    queryKey: ["operations"],
    queryFn: async ({ signal }): Promise<OperationsOverview> => {
      const response = await fetch("/api/operations", { signal, cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 403 ? "No tienes acceso a Administración." : "No se pudo cargar Administración.");
      return response.json();
    },
  });
  const existing = typeof form === "object" ? form : null;

  async function change(path: string, method: "POST" | "PUT", body: object) {
    setError("");
    setFeedback("");
    setBusy(true);
    try {
      const response = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result: { error?: string; token?: string } = await response.json();
      if (!response.ok) throw new Error(errors[result.error ?? ""] ?? "No se pudo guardar el cambio. Revisa los datos.");
      await cache.invalidateQueries({ queryKey: ["operations"] });
      setFeedback("Cambio guardado.");
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el cambio.");
      return null;
    } finally { setBusy(false); }
  }

  async function saveAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const password = String(values.get("password") ?? "");
    const role = values.get("role");
    const body = existing ? { role, enabled: values.get("enabled") === "true", ...(password ? { password } : {}) }
      : { role, password, name: values.get("name"), email: values.get("email") };
    if (await change(`/api/operations/accounts${existing ? `/${encodeURIComponent(existing.id)}` : ""}`, existing ? "PUT" : "POST", body)) setForm(null);
  }
  async function manage(service: string, action: "create" | "rotate" | "revoke") {
    setToken(null);
    const result = await change("/api/operations/tokens", "POST", { service, action });
    if (result) setConfirmation(null);
    if (result?.token) setToken({ service, value: result.token });
  }
  if (query.isPending) return <p className="muted" role="status">Cargando administración…</p>;
  if (query.isError) return <div role="alert" className="inline-error">{query.error.message}
    <Button variant="outline" onClick={() => void query.refetch()}>Reintentar</Button>
  </div>;
  return <div className="alerts-panel">
    <div className="overview"><div><p className="eyebrow"><Shield size={15} /> Instalación local</p>
      <h1>Administración</h1><p className="muted">Gestiona cuentas, credenciales de ingesta y cambios del sistema.</p></div></div>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {feedback && <p className="muted" role="status">{feedback}</p>}
    <Card className="report-card">
      <CardHeader className="report-header"><CardTitle>Cuentas</CardTitle>
        <p className="muted">Los lectores pueden consultar y exportar. Solo los administradores pueden modificar la instalación.</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        <Button className="justify-self-start" onClick={() => { setForm("new"); setError(""); }} disabled={busy}>Nueva cuenta</Button>
        {form && <form key={existing?.id ?? "new"} className="alert-form" onSubmit={(event) => void saveAccount(event)}>
          {!existing && <>
            <div><Label htmlFor="ops-name">Nombre</Label><Input id="ops-name" name="name" required maxLength={100} /></div>
            <div><Label htmlFor="ops-email">Correo</Label><Input id="ops-email" name="email" type="email" required maxLength={254} /></div>
          </>}
          <div><Label htmlFor="ops-password">{existing ? "Nueva contraseña (opcional)" : "Contraseña"}</Label>
            <Input id="ops-password" name="password" type="password" autoComplete="new-password" required={!existing} minLength={12} maxLength={128} /></div>
          <div><Label htmlFor="ops-role">Rol</Label><NativeSelect id="ops-role" name="role" defaultValue={existing?.role ?? "viewer"}>
            <NativeSelectOption value="viewer">Lector</NativeSelectOption><NativeSelectOption value="admin">Administrador</NativeSelectOption>
          </NativeSelect></div>
          {existing && <div><Label htmlFor="ops-enabled">Acceso</Label><NativeSelect id="ops-enabled" name="enabled" defaultValue={String(existing.enabled)}>
            <NativeSelectOption value="true">Activo</NativeSelectOption><NativeSelectOption value="false">Deshabilitado</NativeSelectOption>
          </NativeSelect></div>}
          <div className="alert-form-actions col-span-full"><Button type="button" variant="ghost" disabled={busy} onClick={() => setForm(null)}>Cancelar</Button>
            <Button type="submit" disabled={busy}>Guardar cuenta</Button></div>
        </form>}
        <Table><TableHeader><TableRow><TableHead>Cuenta</TableHead><TableHead>Rol</TableHead><TableHead>Acceso</TableHead><TableHead>Acción</TableHead></TableRow></TableHeader>
          <TableBody>{query.data.accounts.map((item) => <TableRow key={item.id}>
            <TableCell>{item.name}<br /><span className="muted">{item.email}</span></TableCell>
            <TableCell>{roleName[item.role]}</TableCell><TableCell><Badge variant="outline">{item.enabled ? "Activo" : "Deshabilitado"}</Badge></TableCell>
            <TableCell>{item.id === account.id ? <span className="muted">Tu cuenta</span>
              : <Button variant="ghost" aria-label={`Editar ${item.email}`} disabled={busy} onClick={() => { setForm(item); setError(""); }}>Editar</Button>}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </CardContent>
    </Card>
    <Card className="report-card">
      <CardHeader className="report-header"><CardTitle>Tokens por servicio</CardTitle>
        <p className="muted">El secreto solo se muestra al crear o rotar. Rotar o revocar invalida el token anterior.</p>
      </CardHeader>
      <CardContent className="grid gap-3">
        <form className="token-form" onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void manage(String(values.get("service")), "create");
        }}>
          <div><Label htmlFor="token-service">Servicio</Label>
            <Input id="token-service" name="service" pattern="[a-z0-9][a-z0-9_\\-]{0,62}" placeholder="checkout" maxLength={63} required /></div>
          <Button type="submit" disabled={busy}><KeyRound /> Crear token</Button>
        </form>
        {token && <div className="endpoint-filter">
          <div className="min-w-0"><p className="font-semibold">Token de {token.service} · guárdalo ahora</p>
            <code className="break-all" data-testid="issued-token">{token.value}</code></div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(token.value)
              .then(() => setFeedback("Token copiado.")).catch(() => setFeedback("Copia el token manualmente."))}><Copy /> Copiar</Button>
            <Button variant="ghost" size="sm" onClick={() => setToken(null)}>Ocultar token</Button>
          </div>
        </div>}
        {confirmation && <div className="endpoint-filter" aria-live="polite">
          <p>{confirmation.action === "rotate" ? "Rotar" : "Revocar"} el token de {confirmation.service} invalidará la credencial actual.</p>
          <Button variant="ghost" disabled={busy} onClick={() => setConfirmation(null)}>Cancelar</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void manage(confirmation.service, confirmation.action)}>Confirmar</Button>
        </div>}
        <Table><TableHeader><TableRow><TableHead>Servicio</TableHead><TableHead>Estado</TableHead><TableHead>Actualizado</TableHead><TableHead>Acciones</TableHead></TableRow></TableHeader>
          <TableBody>{query.data.tokens.map((item) => <TableRow key={item.service}>
            <TableCell>{item.service}</TableCell><TableCell><Badge variant="outline">{item.active ? "Activo" : "Revocado"}</Badge></TableCell>
            <TableCell>{item.updatedAt ? dateTime.format(new Date(item.updatedAt)) : "Configuración local"}</TableCell>
            <TableCell>{item.active
              ? <><Button variant="ghost" disabled={busy} onClick={() => setConfirmation({ service: item.service, action: "rotate" })}>Rotar</Button>
                <Button variant="ghost" disabled={busy} onClick={() => setConfirmation({ service: item.service, action: "revoke" })}>Revocar</Button></>
              : <Button variant="ghost" disabled={busy} onClick={() => void manage(item.service, "create")}>Recrear</Button>}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </CardContent>
    </Card>
    <Card className="report-card">
      <CardHeader className="report-header"><CardTitle>Auditoría</CardTitle><p className="muted">Últimos 100 cambios administrativos. No se registran contraseñas ni tokens.</p></CardHeader>
      <CardContent className="table-content"><Table><TableHeader><TableRow><TableHead>Fecha</TableHead><TableHead>Actor</TableHead><TableHead>Acción</TableHead><TableHead>Objetivo</TableHead></TableRow></TableHeader>
        <TableBody>{query.data.audit.map((entry) => <TableRow key={entry.id}>
          <TableCell>{dateTime.format(new Date(entry.at))}</TableCell><TableCell>{entry.actor}</TableCell>
          <TableCell>{actions[entry.action] ?? entry.action}</TableCell><TableCell>{entry.target}</TableCell>
        </TableRow>)}</TableBody>
      </Table></CardContent>
    </Card>
  </div>;
}
