export type Role = "admin" | "viewer";
export type Actor = { id: string; role: Role };
export type LocalAccount = { id: string; email: string; name: string; role: Role; enabled: boolean };
export type ServiceToken = { service: string; active: boolean; updatedAt: string };
export type AuditEntry = { id: string; actor: string; action: string; target: string; at: string };
export type OperationsOverview = { accounts: LocalAccount[]; tokens: ServiceToken[]; audit: AuditEntry[] };
