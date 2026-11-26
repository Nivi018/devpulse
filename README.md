# DevPulse

[![CI](https://github.com/Nivi018/devpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/Nivi018/devpulse/actions/workflows/ci.yml)

DevPulse es un tablero de observabilidad HTTP que responde dos preguntas: **¿qué servicio empeoró?** y **¿qué endpoint explica el cambio?** Recibe eventos, compara métricas con el periodo anterior y permite abrir el diagnóstico de una ruta o de una alerta. La demo se ejecuta en local y no necesita Slack ni una cuenta en la nube.

**[Ver demo narrada (1:38)](https://github.com/Nivi018/devpulse/releases/download/v0.1.0/devpulse-demo-principal.mp4)** · [Video corto (0:42)](https://github.com/Nivi018/devpulse/releases/download/v0.1.0/devpulse-demo.mp4) · [Guion por capítulos y galería](demo/README.md)

![Tablero de DevPulse con métricas de solicitudes, errores y latencia p95 sobre tráfico ficticio](docs/tablero.png)

**Vistas:** [Diagnóstico por endpoint](docs/diagnostico-endpoint.png) · [Comparación y rankings](docs/comparacion-periodos.png) · [Alertas](docs/alertas.png) · [Administración](docs/administracion.png)

## Prueba la demo

Requisitos: **Git, Node.js 22.19+ (rama 22) o Node.js 24, npm 10+ y Docker con Compose**. Arranca el motor de Docker antes de ejecutar:

```sh
git clone https://github.com/Nivi018/devpulse.git
cd devpulse
npm ci
npm run local -- --demo
```

Abre **<http://localhost:5178>**. Inicia sesión con `demo@devpulse.local` y la contraseña aleatoria de `.env.demo` (`DEVPULSE_ACCOUNT_PASSWORD`). No hay una contraseña compartida: cada instalación genera la suya. La primera ejecución prepara PostgreSQL y carga hasta 60 días de tráfico ficticio; si falta la imagen de PostgreSQL, Docker debe descargarla.

### Qué mostrar en dos minutos

1. En **Tablero**, selecciona **Últimos 7 días** y busca **Endpoints que empeoraron**. Abre `POST /v1/checkout` para seguir una regresión de errores.
2. En el detalle, explora los gráficos con el cursor o con `Tab` y las flechas. Pulsa **Exportar CSV** para descargar las métricas con los mismos filtros.
3. En **Alertas**, abre el diagnóstico de una transición de ejemplo. La vista conserva la hora y la ventana originales de evaluación.
4. En **Administración**, muestra cómo se separan los permisos de administrador y lector y cómo se auditan las rotaciones de tokens sin revelar secretos.

## Arquitectura y decisiones técnicas

**React, Vite, shadcn/ui, TanStack Query y TanStack Charts** para el cliente; **Hono, Zod, Better Auth, Drizzle y PostgreSQL 16** para la API, las sesiones y los datos. **Docker Compose** levanta PostgreSQL; Node sirve la API y la interfaz compilada desde el mismo origen en modo local.

El proyecto usa SQL para calcular el p95 y agrupar el tráfico en PostgreSQL, en vez de enviar todos los eventos al navegador. La ingesta es idempotente por UUID. Las alertas se registran por cambio de estado y se evalúan con un mínimo de tráfico. Consulta [arquitectura, decisiones y límites](docs/arquitectura.md).

## v1 local

Con Node y Docker instalados, ejecuta `npm ci` una vez. Después, **`npm run local`** arranca PostgreSQL en Compose, aplica migraciones, compila DevPulse y sirve la versión compilada en <http://localhost:5178>. Solo escucha en loopback y no necesita una cuenta de Slack. Informa cuando la API y la base están listas. Para detenerlo usa `Ctrl+C`; la base permanece en Docker.

- **Demostración:** en una instalación nueva, `npm run local -- --demo` agrega datos de ejemplo, un administrador local con credenciales aleatorias en `.env.demo` y un historial de alertas. No sobrescribe un administrador diferente ni contraseñas existentes. Si ya tienes la demo, basta `npm run local`.
- **Administrador propio:** define `DEVPULSE_ACCOUNT_EMAIL`, `DEVPULSE_ACCOUNT_NAME` y `DEVPULSE_ACCOUNT_PASSWORD` en la terminal y ejecuta `npm run account:admin` una vez con PostgreSQL disponible y migrado. En una instalación que ya tiene administrador usa **Administración** para crear cuentas. Los lectores pueden consultar y exportar, pero no editar reglas, reconocer alertas ni abrir Administración. Cambiar el rol, deshabilitar una cuenta o restablecer su contraseña invalida sus sesiones.
- **Operación:** en **Administración** puedes crear, rotar y revocar tokens dedicados. El secreto se muestra una vez; PostgreSQL guarda solo su hash. La auditoría registra actor, acción, objetivo y hora para cambios de cuentas, reglas, tokens y reconocimiento, sin contraseñas ni tokens.
- **Alertas locales:** la bandeja muestra alertas abiertas (incluidas las ya reconocidas). Una recuperación retira la alerta de la bandeja y conserva la apertura y el reconocimiento en el historial. Reconocer no resuelve una alerta.
- **Exportación:** **Exportar CSV** usa los filtros y el corte temporal del tablero. Incluye el resumen de ambos periodos, diferencias, tendencias, endpoints, regresiones y errores recientes.
- **Copias programadas:** `npm run local` crea una copia si no hay una reciente, y comprueba cada minuto si toca la siguiente. Por defecto se ejecuta cada 24 horas y conserva siete copias automáticas. Cambia `LOCAL_BACKUP_INTERVAL_HOURS` y `LOCAL_BACKUP_KEEP` en `.env`. La rotación nunca borra copias manuales. Las copias se verifican antes de publicarse en `backups/`.

Para probar un archivo existente sin tocar la base de trabajo:

```powershell
npm run db:backup -- --verify-restore "backups/devpulse-auto-AAAA-MM-DDTHH-MM-SS-sssZ.dump"
```

La comprobación restaura en una base temporal nueva, verifica las tablas de la v1 y elimina solo esa base. Restaura únicamente archivos de confianza. Los respaldos contienen datos de cuentas: no los subas a Git. Conserva también una copia privada de `.env` por separado; el respaldo de PostgreSQL no la incluye.

## Comparar periodos

El tablero compara automáticamente las últimas 24 horas, 7 días o 30 días con el bloque anterior de igual duración. Los bloques son consecutivos y no se solapan; el filtro de servicio o endpoint se aplica a ambos. Para comparar 30 días se necesitan hasta 60 días de historial (la demo ya los incluye).

- Las tarjetas muestran cambios absolutos en solicitudes, errores 5xx, tasa de errores en **puntos porcentuales (pp)** y latencia p95 en **milisegundos**.
- La tasa de errores y el p95 se comparan solo con **20 solicitudes o más en cada periodo**. Si no hay historial o no se alcanza el mínimo, el tablero lo indica.
- Hay dos rankings de hasta cinco endpoints: los que más aumentaron en tasa de errores y los que más aumentaron en p95. El mínimo se aplica por endpoint. Selecciona una fila para abrir su diagnóstico sin perder el periodo. Un aumento indica una diferencia observada, no una alerta ni una prueba de significancia estadística.

[Captura de los rankings](docs/comparacion-periodos.png)

## Alertas y piloto

[Captura del panel de alertas](docs/alertas.png)

En **Alertas → Nueva regla** un administrador puede elegir un servicio y un umbral para errores 5xx o p95. Se admite una regla por servicio y métrica, con una ventana móvil de 5, 15, 30 o 60 minutos. Los lectores pueden consultar reglas e historial.

El evaluador se ejecuta una vez por minuto. Abre una alerta si la métrica supera el umbral y hay suficientes solicitudes; la recupera al volver al umbral o por debajo con tráfico suficiente. Si no cambia el estado, no genera avisos. Si falta muestra o se pausa la regla, conserva el último estado. El historial enlaza al tablero con la ventana original y la hora de evaluación. Si la retención ya eliminó esos eventos, el historial conserva el valor registrado, pero el detalle puede estar vacío.

**Slack:** configura `SLACK_WEBHOOK_URL` en `.env` con un Incoming Webhook de `hooks.slack.com` y reinicia DevPulse. Las transiciones nuevas se ponen en una cola persistente y se reintentan ante fallos. DevPulse registra una notificación lógica por transición; Slack no ofrece deduplicación de webhooks, por lo que un fallo ambiguo de red puede duplicar una entrega. Las transiciones previas a la configuración no se reenvían. Usa un origen HTTPS accesible al equipo para que los enlaces funcionen fuera de tu máquina.

Para ver el historial de ejemplo sin enviar notificaciones, ejecuta `npm run demo:alerts`. `npm run test:alerts` ejecuta un **piloto sintético** en PostgreSQL local y con Slack simulado: crea una base temporal, prueba apertura y recuperación de ambas métricas y elimina únicamente su base de prueba. Para un piloto con el equipo, empieza con un servicio no productivo, genera un token dedicado, conecta su emisor y confirma una apertura y una recuperación en un canal privado de Slack.

### Tokens, retención y copias

- **Tokens por servicio:** genera un secreto de 32 bytes en hexadecimal por emisor y configura `INGEST_SERVICE_TOKENS='{"mi-servicio":"<token>"}'`. Un token solo autentica eventos de su servicio y el token global no funciona en servicios con token dedicado. Quita `INGEST_TOKEN` para exigir tokens dedicados a todos los emisores. Reinicia DevPulse al rotarlos.
- **Retención:** `TELEMETRY_RETENTION_DAYS=90` elimina telemetría antigua por lotes. El mínimo es 60 días para conservar la comparación de 30 días. Si se omite, no se elimina telemetría. No se purga el historial de alertas.
- **Respaldo en Compose:** `npm run db:backup` guarda un archivo PostgreSQL en `backups/` y comprueba su catálogo. `npm run db:backup -- --verify-restore` además lo restaura en una base temporal y verifica las tablas. Los respaldos contienen telemetría y datos de cuentas: guárdalos de forma privada fuera del equipo y define una frecuencia y rotación.

## Modo de desarrollo

Requiere Node.js 22.19+ (rama 22) o 24 LTS, npm 10+ y Docker con Compose. Si `.env` ya existe, consérvalo y pasa directamente al arranque. En una instalación nueva:

```powershell
npm ci
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Ejecuta el último comando tres veces: usa valores distintos para `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET` e `INGEST_TOKEN`. Activa la línea `INGEST_TOKEN` y sustituye `REEMPLAZA_PASSWORD` en `DATABASE_URL` con el mismo valor de `POSTGRES_PASSWORD`. No compartas `.env` ni `.env.demo`. Si npm requiere una CA corporativa ya instalada en Windows, usa `$env:NODE_USE_SYSTEM_CA='1'`; no desactives la validación TLS.

```powershell
docker compose up -d --wait db
npm run db:migrate
npm run demo:seed
npm run dev
```

Abre <http://localhost:5178>. La demo es opcional, se limita al entorno local y guarda las credenciales en `.env.demo`. Si vuelves a ejecutar `demo:seed`, no duplica los eventos ya generados. Vite reenvía `/api` a `127.0.0.1:3000`. PostgreSQL se publica en `127.0.0.1:55432`.

El registro público está deshabilitado. Para crear una cuenta distinta a la de demostración, define `DEVPULSE_ACCOUNT_EMAIL`, `DEVPULSE_ACCOUNT_NAME` y `DEVPULSE_ACCOUNT_PASSWORD` (12–128 caracteres) en el entorno de la terminal, y ejecuta `npm run account:create`. El comando no modifica contraseñas de cuentas existentes.

## Enviar eventos

Envía un `POST /api/events` con `Authorization: Bearer <INGEST_TOKEN>` y `Content-Type: application/json`. Usa plantillas de rutas, como `/v1/orders/:id`, sin parámetros de consulta, identificadores reales, encabezados ni cuerpos. Envía el mismo UUID si reintentas el mismo evento.

```powershell
node --env-file=.env --input-type=module -e "import {randomUUID} from 'node:crypto'; const r=await fetch(process.env.BETTER_AUTH_URL+'/api/events',{method:'POST',headers:{Authorization:'Bearer '+process.env.INGEST_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({eventId:randomUUID(),occurredAt:new Date().toISOString(),service:'orders',method:'GET',endpoint:'/v1/orders/:id',statusCode:503,durationMs:620})}); console.log(r.status,await r.text());"
```

Verás `orders` en el filtro de servicio después de actualizar el tablero. La API devuelve `201` al registrar el evento, `200` si ese ID ya existía, `400` si el evento no cumple el esquema, `401` si el token falta o es incorrecto, `413` si el cuerpo supera 8 KiB y `415` si no es JSON. Si `orders` tiene un token dedicado, usa ese en vez del global.

| Ruta | Uso |
| --- | --- |
| `GET /api/health` | Comprueba el proceso de la API. |
| `GET /api/ready` | Comprueba la conexión a PostgreSQL. |
| `POST /api/events` | Recibe un evento con credencial de servicio. |
| `GET /api/reports?window=24h&service=orders` | Devuelve el reporte con sesión válida. `service` es opcional. |
| `GET /api/reports?service=orders&method=GET&endpoint=%2Fv1%2Forders%2F%3Aid` | Acota el reporte a un endpoint. Los tres campos son obligatorios en conjunto. |
| `/api/auth/*` | Inicio y cierre de sesión con Better Auth. |

Solo los códigos 5xx cuentan como errores del servidor. El p95 es el percentil 95 de las latencias dentro de cada periodo; si no hay solicitudes, no se calcula. Los gráficos agrupan por horas en la vista de 24 horas y por días UTC en las demás.

## Verificación

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run test:integration  # Con DevPulse en marcha, token configurado y demo sembrada
npm run test:alerts       # Requiere PostgreSQL local configurado; usa una base temporal
```

Las pruebas unitarias ejecutan Hono en memoria. La integración HTTP comprueba la deduplicación, el filtro por endpoint, las tres comparaciones, el orden de los rankings, los casos sin historial o con muestra insuficiente y el cierre de sesión. Borra únicamente sus propios datos de prueba al terminar. La migración se aplica con `npm run db:migrate`; `npm run db:generate` genera una nueva al cambiar el esquema.

`npm run start` sirve la interfaz compilada y la API desde el mismo origen. Para simularlo en local, usa `BETTER_AUTH_URL=http://localhost:3000` sin `NODE_ENV=production`. En producción configura `NODE_ENV=production`, `BETTER_AUTH_URL` con el origen público HTTPS sin barra final, secretos propios y una conexión privada a PostgreSQL. El `Dockerfile` empaqueta la aplicación; termina TLS en el proxy y aplica migraciones antes de arrancar. El servicio de Compose y los datos demo son para desarrollo. Configura la retención y los respaldos para tu despliegue.

Quedan fuera de la v1 local la importación CSV y el editor de reportes personalizados.
