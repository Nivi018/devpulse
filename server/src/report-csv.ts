import type { Report } from "@devpulse/domain/telemetry";

function cell(value: string | number | null | undefined) {
  if (value == null) return "";
  const text = typeof value === "string" && /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

export function reportCsv(report: Report, filter: { window: string; service?: string; method?: string; endpoint?: string }) {
  const { comparison } = report;
  const rows: (string | number | null | undefined)[][] = [
    ["seccion", "periodo", "desde", "hasta", "servicio", "metodo", "endpoint", "solicitudes",
      "errores_5xx", "tasa_5xx_pct", "p95_ms", "codigo_http", "duracion_ms", "antes", "ahora", "cambio", "unidad", "solicitudes_previas"],
  ];
  const scope = [filter.service, filter.method, filter.endpoint];
  const hasBoth = report.summary.requests > 0 && comparison.previous.requests > 0;
  const sufficient = Math.min(report.summary.requests, comparison.previous.requests) >= comparison.minimumRequests;
  rows.push(["resumen", `actual ${filter.window}`, comparison.currentStart, comparison.currentEnd, ...scope,
    report.summary.requests, report.summary.errors, report.summary.requests ? report.summary.errorRate : null, report.summary.p95Ms]);
  rows.push(["resumen", `anterior ${filter.window}`, comparison.previousStart, comparison.currentStart, ...scope,
    comparison.previous.requests, comparison.previous.errors,
    comparison.previous.requests ? comparison.previous.errorRate : null, comparison.previous.p95Ms]);
  rows.push(["cambio_vs_anterior", filter.window, comparison.previousStart, comparison.currentEnd, ...scope,
    hasBoth ? report.summary.requests - comparison.previous.requests : null,
    hasBoth ? report.summary.errors - comparison.previous.errors : null,
    sufficient ? Number((report.summary.errorRate - comparison.previous.errorRate).toFixed(2)) : null,
    sufficient && report.summary.p95Ms !== null && comparison.previous.p95Ms !== null
      ? report.summary.p95Ms - comparison.previous.p95Ms : null]);
  for (const point of report.trend) rows.push(["tendencia", "actual", point.time, null, ...scope,
    point.requests, null, point.requests ? point.errorRate : null, point.p95Ms]);
  for (const entry of report.endpoints) rows.push(["endpoint_lento", "actual", null, null, entry.service, entry.method,
    entry.endpoint, entry.requests, null, null, entry.p95Ms]);
  for (const error of report.recentErrors) rows.push(["error_reciente", "actual", error.time, null, error.service,
    error.method, error.endpoint, null, null, null, null, error.statusCode, error.durationMs]);
  for (const metric of ["errors", "latency"] as const) {
    for (const entry of comparison.regressions[metric]) rows.push([
      metric === "errors" ? "regresion_errores" : "regresion_p95", filter.window,
      comparison.previousStart, comparison.currentEnd, entry.service, entry.method, entry.endpoint,
      entry.currentRequests, null, null, null, null, null, entry.before, entry.after, entry.delta,
      metric === "errors" ? "pp" : "ms", entry.previousRequests,
    ]);
  }
  return "\uFEFF" + rows.map((row) => Array.from({ length: rows[0].length }, (_, i) => cell(row[i])).join(",")).join("\r\n") + "\r\n";
}
