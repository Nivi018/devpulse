import type { Endpoint, Report } from "@devpulse/domain/telemetry";
import { ArrowUpRight, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { format, ms, percent, signedDelta } from "@/lib/report-format";

export function EndpointRegressions({ comparison, inspect }: {
  comparison: Report["comparison"];
  inspect: (route: Endpoint) => void;
}) {
  const { comparableEndpoints, minimumRequests, previous, regressions } = comparison;
  const empty = previous.requests === 0 ? "No hay historial en el periodo anterior."
    : comparableEndpoints === 0 ? `Ningún endpoint tiene ${minimumRequests} solicitudes en cada periodo.`
    : "No se detectaron aumentos en los endpoints comparables.";

  return <section className="regressions" aria-labelledby="regressions-heading">
    <div className="regressions-intro">
      <h2 id="regressions-heading"><TrendingUp size={20} /> Endpoints que empeoraron</h2>
      <p className="muted">Comparación con el periodo anterior · mínimo de {minimumRequests} solicitudes por endpoint en cada periodo.</p>
    </div>
    <div className="trends-grid details-grid">
      {(["errors", "latency"] as const).map((type) => {
        const errors = type === "errors";
        const pretty = errors ? (value: number) => `${percent.format(value)} %` : ms;
        return <Card key={type} className="report-card">
          <CardHeader className="report-header">
            <CardTitle className="report-title">{errors ? "Mayor aumento de errores" : "Mayor aumento de latencia p95"}</CardTitle>
            <p className="muted">{errors ? "Ordenado por puntos porcentuales." : "Ordenado por aumento en milisegundos."}</p>
          </CardHeader>
          <CardContent className="table-content">{regressions[type].length ? <Table>
            <TableHeader><TableRow>
              <TableHead>Endpoint</TableHead>
              <TableHead className="text-right">Antes → Ahora</TableHead>
              <TableHead className="text-right">Cambio</TableHead>
            </TableRow></TableHeader>
            <TableBody>{regressions[type].map((item) => <TableRow key={`${item.service}/${item.method}/${item.endpoint}`}>
              <TableCell><div className="route">
                <Button type="button" variant="ghost" className="route-link"
                  aria-label={`Analizar ${item.method} ${item.endpoint} en ${item.service}`}
                  onClick={() => inspect(item)}>
                  <span><span className="method">{item.method}</span> <code>{item.endpoint}</code></span>
                  <ArrowUpRight aria-hidden="true" />
                </Button>
                <small>{item.service} · {format(item.previousRequests)} → {format(item.currentRequests)} sol.</small>
              </div></TableCell>
              <TableCell className="text-right tabular-nums">{pretty(item.before)} → {pretty(item.after)}</TableCell>
              <TableCell className="delta-worse text-right tabular-nums">{signedDelta(item.delta, errors ? "pp" : "ms")}</TableCell>
            </TableRow>)}</TableBody>
          </Table> : <p className="muted px-2 pb-1">{empty}</p>}</CardContent>
        </Card>;
      })}
    </div>
  </section>;
}
