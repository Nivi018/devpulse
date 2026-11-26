const number = new Intl.NumberFormat("es-MX");
export const percent = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 2 });
export const hour = new Intl.DateTimeFormat("es-MX", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
export const date = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", timeZone: "UTC" });
export const dateTime = new Intl.DateTimeFormat("es-MX", { dateStyle: "short", timeStyle: "short" });
export const format = (n: number) => number.format(n);
export const ms = (n: number | null) => n === null ? "—" : `${format(n)} ms`;
const signed = new Intl.NumberFormat("es-MX", { signDisplay: "exceptZero", maximumFractionDigits: 2 });
export const signedDelta = (value: number, unit = "") => `${signed.format(value)}${unit ? ` ${unit}` : ""}`;
