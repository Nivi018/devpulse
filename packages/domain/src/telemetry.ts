export type Window = "5m" | "15m" | "30m" | "60m" | "24h" | "7d" | "30d";

export type Endpoint = { service: string; method: string; endpoint: string };
export type Summary = { requests: number; errors: number; errorRate: number; p95Ms: number | null };
export type Regression = Endpoint & {
  currentRequests: number;
  previousRequests: number;
  before: number;
  after: number;
  delta: number;
};

export type Report = {
  services: string[];
  summary: Summary;
  comparison: {
    previous: Summary;
    previousStart: string;
    currentStart: string;
    currentEnd: string;
    minimumRequests: number;
    comparableEndpoints: number;
    regressions: { errors: Regression[]; latency: Regression[] };
  };
  trend: { time: string; requests: number; errorRate: number; p95Ms: number | null }[];
  endpoints: (Endpoint & { requests: number; p95Ms: number })[];
  recentErrors: {
    id: string; time: string; service: string; method: string; endpoint: string;
    statusCode: number; durationMs: number;
  }[];
};
