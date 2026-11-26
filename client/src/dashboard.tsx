import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Endpoint, Report, Window } from "@devpulse/domain/telemetry";
import type { AlertChange } from "@devpulse/domain/alerts";
import type { LocalAccount } from "@devpulse/domain/operations";
import {
  Activity, AlertTriangle, ArrowUpRight, BarChart3, Clock3, Download, Gauge, Layers3, LogOut, RefreshCw, X,
} from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MetricTrend } from "@/components/metric-trend";
import { EndpointRegressions } from "@/components/endpoint-regressions";
import { AlertsPanel } from "@/components/alerts-panel";
import { OperationsPanel } from "@/components/operations-panel";
import { dateTime, format, hour, ms, percent, signedDelta } from "@/lib/report-format";

class SessionExpired extends Error {}

function reportParams(window: Window, service: string, endpoint: Endpoint | null, at: string) {
  const query = new URLSearchParams({ window });
  if (service) query.set("service", service);
  if (at) query.set("at", at);
  if (endpoint) {
    query.set("method", endpoint.method);
    query.set("endpoint", endpoint.endpoint);
  }
  return query;
}
async function fetchReport(window: Window, service: string, endpoint: Endpoint | null, at: string, signal: AbortSignal): Promise<Report> {
  const response = await fetch(`/api/reports?${reportParams(window, service, endpoint, at)}`, { signal, cache: "no-store" });
  if (response.status === 401) throw new SessionExpired();
  if (!response.ok) throw new Error("No se pudo cargar el reporte.");
  return response.json() as Promise<Report>;
}

type Delta = { value: number; unit?: string; lowerIsBetter?: boolean };

function Metric({ icon, label, value, detail, tone, delta }: {
  icon: ReactNode; label: string; value: string; detail: string; tone: string; delta?: Delta;
}) {
  return <Card className="metric">
    <CardContent className="metric-content">
      <div className={`metric-icon ${tone}`}>{icon}</div>
      <p className="metric-label">{label}</p>
      <p className="metric-value">{value}</p>
      <p className="muted">{detail}</p>
      {delta && <span className={`metric-delta ${
        !delta.lowerIsBetter || delta.value === 0 ? "" : delta.value > 0 ? "delta-worse" : "delta-better"
      }`}>{signedDelta(delta.value, delta.unit)} <span>vs. anterior</span></span>}
    </CardContent>
  </Card>;
}

export function Dashboard({ account, brand, onSignOut }: { account: LocalAccount; brand: ReactNode; onSignOut: () => Promise<void> }) {
  const cache = useQueryClient();
  const [window, setWindow] = useState<Window>(() => {
    const value = new URLSearchParams(location.search).get("window");
    return value === "7d" || value === "30d" || value === "5m" ||
      value === "15m" || value === "30m" || value === "60m" ? value : "24h";
  });
  const [service, setService] = useState(() => {
    const value = new URLSearchParams(location.search).get("service") ?? "";
    return /^[a-z0-9][a-z0-9_-]{0,62}$/.test(value) ? value : "";
  });
  const [at, setAt] = useState(() => {
    const value = new URLSearchParams(location.search).get("at") ?? "";
    const time = Date.parse(value);
    return Number.isFinite(time) && time <= Date.now() ? new Date(time).toISOString() : "";
  });
  const [view, setView] = useState<"reports" | "alerts" | "operations">("reports");
  const canManage = account.role === "admin";
  const [exportError, setExportError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [endpoint, setEndpoint] = useState<Endpoint | null>(null);
  const [signOutPending, setSignOutPending] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const query = useQuery({
    queryKey: ["report", window, service, endpoint?.method, endpoint?.endpoint, at],
    queryFn: ({ signal }) => fetchReport(window, service, endpoint, at, signal),
    refetchInterval: 60_000,
    enabled: view === "reports",
  });
  const data = query.data;
  const options = data?.services ?? [];
  const comparison = data?.comparison;
  const current = data?.summary;
  const previous = comparison?.previous;
  const hasBoth = Boolean(current?.requests && previous?.requests);
  const sufficient = !!(comparison && current && previous &&
    Math.min(current.requests, previous.requests) >= comparison.minimumRequests);

  function inspect(route: Endpoint) {
    setEndpoint({ service: route.service, method: route.method, endpoint: route.endpoint });
    setService(route.service);
    document.getElementById("overview-heading")?.focus();
  }
  function diagnose(alert: AlertChange) {
    setService(alert.service);
    setEndpoint(null);
    setAt(new Date(alert.occurredAt).toISOString());
    setWindow(({ 5: "5m", 15: "15m", 30: "30m", 60: "60m" } as const)[alert.windowMinutes as 5 | 15 | 30 | 60] ?? "24h");
    setView("reports");
    globalThis.scrollTo(0, 0);
  }
  async function exportCsv() {
    setExportError("");
    setExporting(true);
    try {
      const params = reportParams(window, service, endpoint, at || comparison?.currentEnd || "");
      const response = await fetch(`/api/reports/export.csv?${params}`, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `devpulse-${window}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setExportError("No se pudo descargar el reporte CSV."); }
    finally { setExporting(false); }
  }

  async function leave() {
    setSignOutPending(true);
    setSignOutError("");
    try { await onSignOut(); } catch {
      setSignOutError("No se pudo cerrar la sesión. Inténtalo de nuevo.");
      setSignOutPending(false);
    }
  }

  return <>
    <header className="topbar"><div className="topbar-content">
      {brand}
      <div className="topbar-actions">
        <Button variant={view === "reports" ? "secondary" : "ghost"} aria-pressed={view === "reports"} onClick={() => setView("reports")}>Tablero</Button>
        <Button variant={view === "alerts" ? "secondary" : "ghost"} aria-pressed={view === "alerts"} onClick={() => setView("alerts")}>Alertas</Button>
        {canManage && <Button variant={view === "operations" ? "secondary" : "ghost"} aria-pressed={view === "operations"}
          onClick={() => setView("operations")}>Administración</Button>}
        <Badge variant="outline" className="private-badge">{canManage ? "Administrador" : "Lector"}</Badge>
        <Button variant="ghost" onClick={() => void leave()} disabled={signOutPending}><LogOut /> Salir</Button>
      </div>
    </div></header>
    <main className="dashboard">
      {signOutError && <p className="inline-error" role="alert">{signOutError}</p>}
      {view === "operations" && canManage ? <OperationsPanel account={account} />
        : view === "alerts" ? <AlertsPanel diagnose={diagnose} canManage={canManage} /> : <>
      <div className="overview">
        <div>
          <p className="eyebrow"><Activity size={14} /> Monitoreo de servicios</p>
          <h1 id="overview-heading" tabIndex={-1}>Errores y rendimiento</h1>
          <p className="muted">Identifica picos de errores y endpoints lentos.</p>
        </div>
        <div className="filters">
          <div className="filter">
            <Label htmlFor="report-window">Periodo</Label>
            <NativeSelect id="report-window" value={window} onChange={(event) => setWindow(event.target.value as Window)}>
              {window.endsWith("m") && <NativeSelectOption value={window}>Últimos {window.slice(0, -1)} minutos</NativeSelectOption>}
              <NativeSelectOption value="24h">Últimas 24 horas</NativeSelectOption>
              <NativeSelectOption value="7d">Últimos 7 días</NativeSelectOption>
              <NativeSelectOption value="30d">Últimos 30 días</NativeSelectOption>
            </NativeSelect>
          </div>
          <div className="filter">
            <Label htmlFor="report-service">Servicio</Label>
            <NativeSelect id="report-service" value={service} onChange={(event) => {
              setEndpoint(null);
              setService(event.target.value);
            }}>
              <NativeSelectOption value="">Todos los servicios</NativeSelectOption>
              {service && !options.includes(service) && <NativeSelectOption value={service}>{service}</NativeSelectOption>}
              {options.map((name) => <NativeSelectOption key={name} value={name}>{name}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          <Button variant="outline" size="icon" className="refresh" onClick={() => void query.refetch()}
            disabled={query.isFetching} aria-label="Actualizar reporte" title="Actualizar reporte">
            <RefreshCw className={query.isFetching ? "animate-spin" : ""} />
          </Button>
          <Button variant="outline" className="refresh" onClick={() => void exportCsv()} disabled={!data || exporting}>
            <Download /> {exporting ? "Exportando…" : "Exportar CSV"}
          </Button>
        </div>
      </div>
      {exportError && <p className="inline-error" role="alert">{exportError}</p>}
      {at && <div className="endpoint-filter">
        <div><p className="eyebrow">Diagnóstico histórico</p><p className="muted">Datos hasta {dateTime.format(new Date(at))}.</p></div>
        <Button variant="outline" size="sm" onClick={() => {
          setAt("");
          if (window.endsWith("m")) setWindow("24h");
          const url = new URL(location.href);
          url.searchParams.delete("at");
          if (url.searchParams.get("window")?.endsWith("m")) url.searchParams.delete("window");
          history.replaceState(null, "", url);
        }}>Volver a datos actuales</Button>
      </div>}
      {endpoint && <div className="endpoint-filter">
        <div className="min-w-0">
          <p className="eyebrow">Analizando endpoint</p>
          <p className="break-all"><span className="method">{endpoint.method}</span> <code>{endpoint.endpoint}</code></p>
          <p className="muted">{endpoint.service}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => {
          setEndpoint(null);
          document.getElementById("overview-heading")?.focus();
        }}><X /> Quitar filtro</Button>
      </div>}
      {query.isError ? <Card className="report-card"><CardContent className="state-panel" role="alert">
        <AlertTriangle />
        <p>{query.error instanceof SessionExpired ? "Tu sesión ha caducado." : "No se pudo cargar el reporte."}</p>
        {query.error instanceof SessionExpired
          ? <Button onClick={() => {
            cache.removeQueries({ queryKey: ["report"] });
            cache.removeQueries({ queryKey: ["operations"] });
            cache.removeQueries({ queryKey: ["alerts"] });
            cache.setQueryData(["session"], null);
          }}>Volver a iniciar sesión</Button>
          : <Button onClick={() => void query.refetch()}>Reintentar</Button>}
      </CardContent></Card> : !data ? <Card className="report-card">
        <CardContent className="state-panel" role="status"><RefreshCw className="animate-spin" /> Cargando métricas…</CardContent>
      </Card> : <>
        <div className="report-meta">
          {(service ? service.endsWith("-demo") : options.some((name) => name.endsWith("-demo"))) &&
            <Badge variant="outline" className="demo-badge">Incluye datos de demostración</Badge>}
          <span className="muted" role="status">Actualizado a las {hour.format(query.dataUpdatedAt)}</span>
        </div>
        {comparison && current && previous && <section className="comparison-note" aria-label="Comparación de periodos">
          <div>
            <p className="font-semibold">Comparado con el periodo anterior</p>
            <p className="muted">Anterior: {dateTime.format(new Date(comparison.previousStart))} → {dateTime.format(new Date(comparison.currentStart))}</p>
            <p className="muted">Actual: {dateTime.format(new Date(comparison.currentStart))} → {dateTime.format(new Date(comparison.currentEnd))}</p>
          </div>
          {!sufficient && <p className="comparison-status muted" role="status">
            {previous.requests === 0 ? "Sin datos en el periodo anterior."
              : current.requests === 0 ? "Sin datos en el periodo actual."
              : `Muestra insuficiente para comparar tasa de errores y p95 (${comparison.minimumRequests} solicitudes mínimas en cada periodo).`}
          </p>}
        </section>}
        <section className="metrics-grid" aria-label="Indicadores del periodo">
          <Metric icon={<Layers3 size={18} />} tone="tone-neutral" label="Solicitudes" value={format(data.summary.requests)} detail="Eventos del periodo"
            delta={hasBoth && previous ? { value: data.summary.requests - previous.requests } : undefined} />
          <Metric icon={<AlertTriangle size={18} />} tone="tone-rose" label="Errores 5xx" value={format(data.summary.errors)} detail="Respuestas del servidor"
            delta={hasBoth && previous ? { value: data.summary.errors - previous.errors } : undefined} />
          <Metric icon={<BarChart3 size={18} />} tone="tone-rose" label="Tasa de errores"
            value={data.summary.requests ? `${percent.format(data.summary.errorRate)} %` : "—"} detail="Errores 5xx / solicitudes"
            delta={sufficient && previous ? { value: data.summary.errorRate - previous.errorRate, unit: "pp", lowerIsBetter: true } : undefined} />
          <Metric icon={<Gauge size={18} />} tone="tone-teal" label="Latencia p95" value={ms(data.summary.p95Ms)} detail="Percentil 95 del periodo"
            delta={sufficient && previous && previous.p95Ms !== null && data.summary.p95Ms !== null
              ? { value: data.summary.p95Ms - previous.p95Ms, unit: "ms", lowerIsBetter: true } : undefined} />
        </section>
        <section className="trends-grid" aria-label="Tendencias">
          <MetricTrend kind="errors" window={window} trend={data.trend} />
          <MetricTrend kind="latency" window={window} trend={data.trend} />
        </section>
        {!endpoint && <EndpointRegressions comparison={data.comparison} inspect={inspect} />}
        <section className="trends-grid details-grid" aria-label="Detalle por endpoint">
          <Card className="report-card">
            <CardHeader className="report-header"><CardTitle className="report-title"><Gauge size={16} /> {endpoint ? "Detalle del endpoint" : "Endpoints más lentos"}</CardTitle>
              <p className="muted">{endpoint ? "Solicitudes y latencia p95 de la ruta seleccionada." : "Hasta 10 rutas por latencia p95. Selecciona una para investigarla."}</p>
            </CardHeader>
            <CardContent className="table-content">
              <Table>
                <TableHeader><TableRow><TableHead>Endpoint</TableHead><TableHead className="text-right">Peticiones</TableHead><TableHead className="text-right">p95</TableHead></TableRow></TableHeader>
                <TableBody>{data.endpoints.length ? data.endpoints.map((item) =>
                  <TableRow key={`${item.service}/${item.method}/${item.endpoint}`}>
                    <TableCell><Route item={item} inspect={endpoint ? undefined : inspect} /></TableCell><TableCell className="text-right">{format(item.requests)}</TableCell>
                    <TableCell className="text-right latency-value">{ms(item.p95Ms)}</TableCell>
                  </TableRow>) : <TableRow><TableCell colSpan={3}>Sin endpoints en el periodo.</TableCell></TableRow>}</TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card className="report-card">
            <CardHeader className="report-header"><CardTitle className="report-title"><Clock3 size={16} /> Errores recientes</CardTitle>
              <p className="muted">Las últimas respuestas 5xx registradas.</p>
            </CardHeader>
            <CardContent className="table-content">
              <Table>
                <TableHeader><TableRow><TableHead>Endpoint</TableHead><TableHead>Código</TableHead><TableHead className="text-right">Hora</TableHead></TableRow></TableHeader>
                <TableBody>{data.recentErrors.length ? data.recentErrors.map((item) =>
                  <TableRow key={item.id}>
                    <TableCell><Route item={item} inspect={endpoint ? undefined : inspect} /></TableCell>
                    <TableCell><Badge variant="outline" className="code-badge">{item.statusCode}</Badge></TableCell>
                    <TableCell className="text-right"><time title={dateTime.format(new Date(item.time))} dateTime={item.time}>{hour.format(new Date(item.time))}</time></TableCell>
                  </TableRow>) : <TableRow><TableCell colSpan={3}>No hay errores 5xx en este periodo.</TableCell></TableRow>}</TableBody>
              </Table>
            </CardContent>
          </Card>
        </section>
      </>}
      </>}
    </main>
  </>;
}

function Route({ item, inspect }: { item: Endpoint; inspect?: (item: Endpoint) => void }) {
  const title = <span><span className="method">{item.method}</span> <code>{item.endpoint}</code></span>;
  return <div className="route">
    {inspect ? <Button type="button" variant="ghost" className="route-link"
      aria-label={`Analizar ${item.method} ${item.endpoint} en ${item.service}`}
      onClick={() => inspect(item)}>{title}<ArrowUpRight size={14} aria-hidden="true" /></Button> : <div>{title}</div>}
    <small>{item.service}</small>
  </div>;
}
