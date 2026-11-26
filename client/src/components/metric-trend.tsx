import type { Report, Window } from "@devpulse/domain/telemetry";
import { defineChart } from "@tanstack/charts";
import { areaY } from "@tanstack/charts/area";
import { crosshair } from "@tanstack/charts/crosshair";
import { dot } from "@tanstack/charts/dot";
import { lineY } from "@tanstack/charts/line";
import { decorative } from "@tanstack/charts/mark/decorative";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleUtc } from "@tanstack/charts/scales/time";
import { tooltip } from "@tanstack/charts/tooltip";
import { useId, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { date, dateTime, format, hour, ms, percent } from "@/lib/report-format";

export function MetricTrend({ trend, window, kind }: {
  trend: Report["trend"];
  window: Window;
  kind: "errors" | "latency";
}) {
  const id = useId();
  const gradientId = `trend-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const errors = kind === "errors";
  const hourly = window !== "7d" && window !== "30d";
  const label = errors ? "Tasa de errores" : "Latencia p95";
  const description = errors
    ? "Porcentaje de solicitudes con respuesta 5xx"
    : "Tiempo por debajo del que termina el 95 % de las solicitudes";

  const definition = useMemo(() => {
    const rows = trend.map((bin) => ({
      time: new Date(bin.time),
      value: bin.requests ? (errors ? bin.errorRate : bin.p95Ms) : null,
    }));
    const first = rows[0]?.time;
    const last = rows.at(-1)?.time;
    if (!first || !last || !rows.some(({ value }) => value !== null)) return null;

    const color = errors ? "var(--trend-error)" : "var(--primary)";
    const step = errors ? 2 : 100;
    const top = Math.ceil(Math.max(1, ...rows.map(({ value }) => value ?? 0)) / step) * step;
    const domainEnd = +last === +first ? new Date(+first + 3_600_000) : last;
    const isolated = rows.filter((row, i) =>
      row.value !== null && rows[i - 1]?.value == null && rows[i + 1]?.value == null,
    );

    return defineChart({
      theme: {
        foreground: "var(--foreground)", muted: "var(--muted-foreground)",
        grid: "var(--border)", background: "transparent", palette: [color],
      },
      margin: { top: 12, right: 24, bottom: 27, left: 44 },
      gradients: [{
        id: gradientId, x1: 0, y1: 0, x2: 0, y2: 1,
        stops: [{ offset: 0, color, opacity: .26 }, { offset: 1, color, opacity: 0 }],
      }],
      marks: [
        decorative(areaY(rows, { x: "time", y1: 0, y2: "value", fill: `url(#${gradientId})`, fillOpacity: 1 })),
        lineY(rows, { x: "time", y: "value", stroke: color, strokeWidth: 2.5 }),
        decorative(dot(isolated, { x: "time", y: "value", fill: color, r: 3.5 })),
        crosshair({ x: { stroke: color, strokeOpacity: .75, strokeDasharray: "4 3" }, y: false }),
      ],
      scales: {
        x: {
          scale: scaleUtc().domain([first, domainEnd]),
          axis: {
            line: false, ticks: { count: 4, size: 0, padding: 8, format: (hourly ? hour : date).format },
            tickLabels: { fontSize: 11, thin: { minGap: 12, priority: "ends" } },
          },
        },
        y: {
          scale: scaleLinear().domain([0, top]), grid: true,
          axis: {
            line: false,
            ticks: {
              values: [0, top / 4, top / 2, top * .75, top], size: 0, padding: 8,
              format: (value: number) => errors ? `${percent.format(value)}%` : format(value),
            },
            tickLabels: { fontSize: 11 },
          },
        },
      },
      tooltip: {
        use: tooltip,
        className: "metric-trend-tooltip",
        format: ({ xValue, yValue }) =>
          `${(hourly ? dateTime : date).format(xValue)} · ${errors ? `${percent.format(yValue)} % de errores` : ms(yValue)}`,
      },
    });
  }, [errors, gradientId, hourly, trend]);

  return <Card className="report-card">
    <CardHeader className="report-header">
      <CardTitle className="report-title">{label}</CardTitle>
      <p className="muted">{description}</p>
    </CardHeader>
    <CardContent>
      {definition ? <Chart definition={definition} height={188}
        className="metric-trend" ariaLabel={`Serie temporal: ${label}`} ariaDescription={description} />
        : <p className="metric-trend-empty muted">Sin solicitudes en este periodo</p>}
      <p className="chart-caption">{window === "5m" || window === "15m" ? "Por minuto · hora local"
        : window === "30m" || window === "60m" ? "Cada 5 minutos · hora local"
        : hourly ? "Por hora · hora local" : "Por día · UTC"}</p>
    </CardContent>
  </Card>;
}
