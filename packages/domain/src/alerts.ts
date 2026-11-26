export type AlertMetric = "error_rate" | "p95";
export type RuleInput = {
  service: string;
  metric: AlertMetric;
  threshold: number;
  windowMinutes: number;
  minimumRequests: number;
  enabled: boolean;
};
export type AlertRule = RuleInput & { id: string; open: boolean };
export type AlertChange = {
  id: string;
  service: string;
  metric: AlertMetric;
  threshold: number;
  windowMinutes: number;
  value: number;
  requests: number;
  occurredAt: string;
  state: "opened" | "recovered";
  delivery: "pending" | "sent" | "failed" | "not_configured";
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
};
export type AlertOverview = { slackConfigured: boolean; rules: AlertRule[]; history: AlertChange[]; inbox: AlertChange[] };
