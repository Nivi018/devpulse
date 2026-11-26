# Arquitectura de DevPulse

DevPulse es una aplicación de portafolio orientada a una instalación local de un equipo. No es un servicio alojado ni una plataforma multiempresa.

```mermaid
flowchart LR
    S[Servicio emisor] -->|Evento HTTP y token dedicado| A[API Hono]
    B[Tablero React] -->|Sesión Better Auth| A
    A -->|Validación Zod y SQL parametrizado| P[(PostgreSQL 16)]
    P -->|Métricas agregadas| A
    W[Evaluador local de alertas] --> P
    W -.->|Webhook opcional| L[Slack]
    R[Respaldo local] -->|pg_dump| P
```

| Carpeta | Responsabilidad |
| --- | --- |
| `client/` | Autenticación, tablero, gráficas, alertas, gestión de usuarios y tokens. |
| `server/src/` | API, ingesta, cálculo de reportes, exportación, permisos, auditoría y evaluación de alertas. |
| `server/drizzle/` | Historial de migraciones de PostgreSQL. |
| `packages/domain/` | Contratos de tipos compartidos; no hay dependencias de ejecución en el navegador. |
| `scripts/` | Arranque local, respaldo programado y restauración de verificación. |

## Decisiones y compromisos

- **Ingesta:** `POST /api/events` recibe un evento HTTP por solicitud. Solo acepta un esquema acotado de telemetría, con una plantilla de ruta sin query string y sin cuerpos ni encabezados de las solicitudes observadas. Un reintento con el mismo UUID no duplica la fila. En producción, el emisor debe generar ese ID una sola vez y reutilizarlo al reintentar.
- **Reportes:** PostgreSQL calcula `percentile_cont(.95)`, la tasa 5xx y las series de tiempo. Los índices temporales y compuestos por servicio/fecha apoyan los filtros. La comparación usa ventanas contiguas, no solapadas, y el ranking excluye rutas con menos de 20 solicitudes en cualquiera de ellas. El navegador solo recibe agregados y un detalle limitado.
- **Alertas:** un evaluador consulta las ventanas móviles por servicio. Si no hay muestra suficiente conserva el estado. Al pasar de normal a degradado, o al recuperarse, la transición y su salida se guardan en PostgreSQL. La bandeja local no depende de Slack. Slack usa reintentos persistentes y puede recibir duplicados en fallos de red ambiguos.
- **Permisos:** Better Auth gestiona las sesiones. La API verifica el rol de cada cuenta antes de permitir cambios; no depende de que el cliente oculte botones. El secreto de un token emitido desde el panel se muestra una vez; la base almacena su hash. La auditoría de cambios guarda actor, acción, objetivo y fecha.
- **Operación:** la demo crea credenciales aleatorias. El modo local se limita a loopback. Los respaldos automáticos rotan mientras el proceso local está activo y pueden restaurarse en una base temporal. Las capturas y el conjunto de datos demo son ficticios.

## Límites

El cálculo exacto de percentiles lee los eventos de la ventana seleccionada. No hay un benchmark de alto volumen documentado, agregados materializados incrementales, garantía de entrega exactamente una vez a Slack ni alta disponibilidad. Antes de una instalación compartida convendría validar carga y retención con tráfico representativo, terminar TLS y proteger los respaldos fuera del equipo.
