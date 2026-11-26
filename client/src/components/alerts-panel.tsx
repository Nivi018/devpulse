import type { AlertChange, AlertOverview, AlertRule, RuleInput } from "@devpulse/domain/alerts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Pencil, Plus, X } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { dateTime, format, percent } from "@/lib/report-format";

const metrics = { error_rate: "Tasa de errores 5xx", p95: "Latencia p95" };
const delivery = { pending: "En cola", sent: "Enviado", failed: "Falló", not_configured: "Sin Slack" };
const initialRule: RuleInput = { service: "", metric: "error_rate", threshold: 5, windowMinutes: 15, minimumRequests: 100, enabled: true };
const pretty = (metric: RuleInput["metric"], value: number) =>
  metric === "error_rate" ? `${percent.format(value)} %` : `${format(value)} ms`;

export function AlertsPanel({ diagnose, canManage }: { diagnose: (alert: AlertChange) => void; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AlertRule | null>(null);
  const [openForm, setOpenForm] = useState(false);
  const [metric, setMetric] = useState<RuleInput["metric"]>("error_rate");
  const query = useQuery({
    queryKey: ["alerts"], refetchInterval: 15_000,
    queryFn: async ({ signal }): Promise<AlertOverview> => {
      const response = await fetch("/api/alerts", { signal, cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 401 ? "Tu sesión ha caducado." : "No se pudieron cargar las alertas.");
      return response.json();
    },
  });
  const save = useMutation({
    mutationFn: async ({ id, rule }: { id?: string; rule: RuleInput }) => {
      const response = await fetch(id ? `/api/alerts/rules/${id}` : "/api/alerts/rules", {
        method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rule),
      });
      if (!response.ok) throw new Error(response.status === 409
        ? "Ya existe una regla para este servicio y métrica."
        : response.status === 400 ? "Revisa los valores de la regla." : "No se pudo guardar la regla.");
    },
    onSuccess: async () => {
      setOpenForm(false);
      setEditing(null);
      await queryClient.invalidateQueries({ queryKey: ["alerts"] });
      document.getElementById("alerts-heading")?.focus();
    },
  });
  const acknowledge = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(`/api/alerts/${id}/acknowledge`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
      });
      if (!response.ok) throw new Error("No se pudo reconocer la alerta.");
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["alerts"] }),
  });
  function recognition(change: AlertChange) {
    if (change.state !== "opened") return "—";
    if (change.acknowledgedAt) return <div>Reconocida<br /><span className="muted">{change.acknowledgedBy}</span></div>;
    return canManage ? <Button size="sm" variant="outline" disabled={acknowledge.isPending}
      onClick={() => acknowledge.mutate(change.id)}>Reconocer</Button> : "Sin reconocer";
  }
  function edit(rule: AlertRule | null) {
    save.reset();
    setEditing(rule);
    setMetric(rule?.metric ?? initialRule.metric);
    setOpenForm(true);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rule = {
      service: editing?.service ?? String(form.get("service") ?? "").trim(),
      metric,
      threshold: Number(form.get("threshold")),
      windowMinutes: Number(form.get("windowMinutes")),
      minimumRequests: Number(form.get("minimumRequests")),
      enabled: form.get("enabled") === "true",
    };
    save.mutate({ id: editing?.id, rule });
  }
  const values = editing ?? initialRule;
  return <div className="alerts-panel">
    <div className="overview">
      <div><p className="eyebrow"><Bell size={14} /> Monitoreo de servicios</p>
        <h1 id="alerts-heading" tabIndex={-1}>Alertas</h1>
        <p className="muted">Define umbrales por servicio y revisa aperturas y recuperaciones.</p>
      </div>
      {canManage && <Button onClick={() => edit(null)}><Plus /> Nueva regla</Button>}
    </div>
    {query.isPending ? <p className="muted" role="status">Cargando alertas…</p>
      : query.isError ? <div className="inline-error" role="alert">{query.error.message}
        <Button variant="outline" onClick={() => void query.refetch()}>Reintentar</Button>
      </div> : <>
        <p className="muted" role="status">
          {query.data.slackConfigured ? "Slack configurado para este espacio de trabajo." : "Slack no configurado. Las transiciones se registran sin envío."}
        </p>
        {acknowledge.isError && <p className="inline-error" role="alert">{acknowledge.error.message}</p>}
        <Card className="report-card">
          <CardHeader className="report-header"><CardTitle>Bandeja local</CardTitle>
            <p className="muted">Las alertas abiertas aparecen aquí, con o sin Slack. Reconocerlas no cambia su estado.</p>
          </CardHeader>
          <CardContent className="table-content"><Table>
            <TableHeader><TableRow><TableHead>Servicio / métrica</TableHead><TableHead>Abierta desde</TableHead>
              <TableHead>Valor / umbral</TableHead><TableHead>Revisión</TableHead><TableHead>Acción</TableHead></TableRow></TableHeader>
            <TableBody>{query.data.inbox.length ? query.data.inbox.map((change) => <TableRow key={change.id}>
              <TableCell>{change.service} · {metrics[change.metric]}</TableCell>
              <TableCell>{dateTime.format(new Date(change.occurredAt))}</TableCell>
              <TableCell>{pretty(change.metric, change.value)} / {pretty(change.metric, change.threshold)}</TableCell>
              <TableCell>{recognition(change)}</TableCell>
              <TableCell><Button variant="ghost" onClick={() => diagnose(change)}>Ver diagnóstico</Button></TableCell>
            </TableRow>) : <TableRow><TableCell colSpan={5}>No hay alertas abiertas.</TableCell></TableRow>}</TableBody>
          </Table></CardContent>
        </Card>
        {canManage && openForm && <Card className="report-card">
          <CardHeader className="report-header"><CardTitle>{editing ? "Editar regla" : "Nueva regla de alerta"}</CardTitle>
            <p className="muted">La regla se abre al superar el umbral dentro de la ventana móvil. Con tráfico insuficiente se conserva el estado.</p>
          </CardHeader>
          <CardContent>
            <form key={editing?.id ?? "new"} onSubmit={submit} className="alert-form">
              <div><Label htmlFor="alert-service">Servicio</Label><Input id="alert-service" name="service" required
                pattern="[a-z0-9][a-z0-9_\\-]{0,62}" maxLength={63} placeholder="payments-demo" defaultValue={values.service} disabled={!!editing} /></div>
              <div><Label htmlFor="alert-metric">Métrica</Label><NativeSelect id="alert-metric" disabled={!!editing} value={metric}
                onChange={(event) => setMetric(event.target.value as RuleInput["metric"])}>
                <NativeSelectOption value="error_rate">Tasa de errores 5xx</NativeSelectOption>
                <NativeSelectOption value="p95">Latencia p95</NativeSelectOption>
              </NativeSelect></div>
              <div><Label htmlFor="alert-threshold">{metric === "error_rate" ? "Umbral (%)" : "Umbral (ms)"}</Label>
                <Input key={metric} id="alert-threshold" name="threshold" type="number" required min={0}
                  max={metric === "error_rate" ? 100 : 3_600_000} step="0.01"
                  defaultValue={editing ? values.threshold : metric === "error_rate" ? 5 : 550} /></div>
              <div><Label htmlFor="alert-window">Ventana</Label><NativeSelect id="alert-window" name="windowMinutes" defaultValue={values.windowMinutes}>
                {[5, 15, 30, 60].map((minutes) => <NativeSelectOption key={minutes} value={minutes}>{minutes} min</NativeSelectOption>)}
              </NativeSelect></div>
              <div><Label htmlFor="alert-minimum">Solicitudes mínimas</Label><Input id="alert-minimum" name="minimumRequests"
                type="number" required min={1} max={1_000_000} defaultValue={values.minimumRequests} /></div>
              <div><Label htmlFor="alert-enabled">Evaluación</Label><NativeSelect id="alert-enabled" name="enabled" defaultValue={String(values.enabled)}>
                <NativeSelectOption value="true">Activa</NativeSelectOption><NativeSelectOption value="false">Pausada</NativeSelectOption>
              </NativeSelect></div>
              {save.isError && <p className="inline-error col-span-full" role="alert">{save.error.message}</p>}
              <div className="alert-form-actions col-span-full">
                <Button type="button" variant="ghost" onClick={() => setOpenForm(false)} disabled={save.isPending}><X /> Cancelar</Button>
                <Button type="submit" disabled={save.isPending}>{save.isPending ? "Guardando…" : "Guardar regla"}</Button>
              </div>
            </form>
          </CardContent>
        </Card>}
        <Card className="report-card">
          <CardHeader className="report-header"><CardTitle>Reglas por servicio</CardTitle></CardHeader>
          <CardContent className="table-content"><Table>
            <TableHeader><TableRow><TableHead>Servicio</TableHead><TableHead>Métrica</TableHead><TableHead>Umbral</TableHead>
              <TableHead>Ventana / mínimo</TableHead><TableHead>Estado</TableHead><TableHead>Acción</TableHead></TableRow></TableHeader>
            <TableBody>{query.data.rules.length ? query.data.rules.map((rule) => <TableRow key={rule.id}>
              <TableCell>{rule.service}</TableCell><TableCell>{metrics[rule.metric]}</TableCell><TableCell>{pretty(rule.metric, rule.threshold)}</TableCell>
              <TableCell>{rule.windowMinutes} min / {format(rule.minimumRequests)}</TableCell>
              <TableCell><Badge variant="outline" className={rule.open && rule.enabled ? "code-badge" : ""}>
                {!rule.enabled ? "Pausada" : rule.open ? "Abierta" : "Sin alerta activa"}
              </Badge></TableCell>
              <TableCell>{canManage ? <Button variant="ghost" onClick={() => edit(rule)} aria-label={`Editar ${rule.service}: ${metrics[rule.metric]}`}><Pencil /> Editar</Button> : "—"}</TableCell>
            </TableRow>) : <TableRow><TableCell colSpan={6}>Todavía no hay reglas.</TableCell></TableRow>}</TableBody>
          </Table></CardContent>
        </Card>
        <Card className="report-card">
          <CardHeader className="report-header"><CardTitle>Historial de alertas</CardTitle>
            <p className="muted">Últimas 100 aperturas y recuperaciones.</p>
          </CardHeader>
          <CardContent className="table-content"><Table>
            <TableHeader><TableRow><TableHead>Fecha</TableHead><TableHead>Servicio / métrica</TableHead><TableHead>Estado</TableHead>
              <TableHead>Valor / umbral</TableHead><TableHead>Revisión</TableHead><TableHead>Slack</TableHead><TableHead>Acción</TableHead></TableRow></TableHeader>
            <TableBody>{query.data.history.length ? query.data.history.map((change) => <TableRow key={change.id}>
              <TableCell>{dateTime.format(new Date(change.occurredAt))}</TableCell>
              <TableCell>{change.service} · {metrics[change.metric]}</TableCell>
              <TableCell><Badge variant="outline" className={change.state === "opened" ? "code-badge" : ""}>
                {change.state === "opened" ? "Abierta" : "Recuperada"}
              </Badge></TableCell>
              <TableCell>{pretty(change.metric, change.value)} / {pretty(change.metric, change.threshold)}</TableCell>
              <TableCell>{recognition(change)}</TableCell>
              <TableCell>{delivery[change.delivery]}</TableCell><TableCell><Button variant="ghost" onClick={() => diagnose(change)}>Ver diagnóstico</Button></TableCell>
            </TableRow>) : <TableRow><TableCell colSpan={7}>No se han registrado transiciones.</TableCell></TableRow>}</TableBody>
          </Table></CardContent>
        </Card>
      </>}
  </div>;
}
