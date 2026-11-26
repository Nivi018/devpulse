import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LocalAccount } from "@devpulse/domain/operations";
import { Activity, ArrowRight, CircleAlert, LoaderCircle, LockKeyhole } from "lucide-react";
import { StrictMode, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dashboard } from "./dashboard";
import "./index.css";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

async function session(): Promise<LocalAccount | null> {
  const response = await fetch("/api/private/session-check", { cache: "no-store" });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("No se pudo verificar la sesión.");
  return (await response.json() as { account: LocalAccount }).account;
}

function Brand() {
  return <span className="brand"><span className="brand-icon"><Activity size={19} /></span> DevPulse</span>;
}

function Login() {
  const cache = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: values.get("email"), password: values.get("password") }),
      });
      if (!response.ok) {
        setError(response.status === 401 || response.status === 400
          ? "El correo o la contraseña no son correctos."
          : "No se pudo iniciar sesión. Intenta de nuevo.");
        return;
      }
      await cache.invalidateQueries({ queryKey: ["session"] });
    } catch {
      setError("No se pudo conectar con DevPulse.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-panel" aria-labelledby="login-title">
        <Brand />
        <div className="login-intro">
          <p className="eyebrow"><LockKeyhole size={13} /> Acceso privado</p>
          <h1 id="login-title">Inicia sesión</h1>
          <p>Consulta los errores y el rendimiento de tus servicios desde un solo tablero.</p>
        </div>
        <form className="grid gap-4" onSubmit={(event) => void submit(event)}>
          <div className="grid gap-2">
            <Label htmlFor="email">Correo electrónico</Label>
            <Input id="email" name="email" type="email" autoComplete="username" required placeholder="nombre@equipo.com" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="password">Contraseña</Label>
            <Input id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          {error && <p className="inline-error" role="alert"><CircleAlert size={17} /> {error}</p>}
          <Button type="submit" disabled={pending} className="mt-1 w-full">
            {pending ? <LoaderCircle className="animate-spin" /> : <ArrowRight />} Entrar al tablero
          </Button>
        </form>
        <p className="login-foot">Solo para cuentas autorizadas. No hay registro público.</p>
      </section>
    </main>
  );
}

function App() {
  const cache = useQueryClient();
  const state = useQuery({ queryKey: ["session"], queryFn: session, staleTime: 30_000 });
  async function signOut() {
    const response = await fetch("/api/auth/sign-out", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
    if (!response.ok) throw new Error("No se pudo cerrar la sesión.");
    await cache.cancelQueries({ queryKey: ["report"] });
    cache.removeQueries({ queryKey: ["report"] });
    await cache.cancelQueries({ queryKey: ["alerts"] });
    cache.removeQueries({ queryKey: ["alerts"] });
    await cache.cancelQueries({ queryKey: ["operations"] });
    cache.removeQueries({ queryKey: ["operations"] });
    cache.setQueryData(["session"], null);
  }

  if (state.isPending || state.isError) {
    return <main className="login-shell">
      <section className="login-panel grid gap-4"><Brand />
        <p role={state.isError ? "alert" : "status"}>
          {state.isError ? "No se pudo verificar la sesión." : "Comprobando sesión…"}
        </p>
        {state.isError && <Button onClick={() => void state.refetch()}>Reintentar</Button>}
      </section>
    </main>;
  }
  if (!state.data) return <Login />;
  return <Dashboard account={state.data} brand={<Brand />} onSignOut={signOut} />;
}

const root = document.getElementById("root");
if (!root) throw new Error("No se encontró el punto de entrada");
createRoot(root).render(
  <StrictMode><QueryClientProvider client={queryClient}><App /></QueryClientProvider></StrictMode>,
);
