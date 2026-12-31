# Guía Práctica: Flujo de Trabajo Local y Auditoría con Grafana + Loki (LogQL)

Este documento es tu manual de referencia rápida para entender **cómo trabajar en el día a día** con el stack local de observabilidad y **qué comandos LogQL usar en Grafana** para investigar errores, auditar usuarios/IPs y medir rendimiento.

---

## 1. Flujo de Trabajo: `start:dev` vs `obs:up` + `start:obs`

En tu proyecto tienes **dos modos de trabajar en local** según lo que estés haciendo ese día. Ninguno de los dos modifica ni ensucia tus credenciales reales de **Grafana Cloud** guardadas en tu `.env`.

```mermaid
flowchart TB
    subgraph Ligero["Modo 1: Desarrollo Diario Ligero (Sin Docker extra)"]
        Dev["npm run start:dev"] --> Consola1["Terminal con colores"]
        Dev --> Archivos1["Archivos JSON en ./logs/"]
    end

    subgraph Completo["Modo 2: Desarrollo con Observabilidad Completa"]
        Up["1. npm run obs:up<br/>(Enciende Loki + Prometheus + Grafana)"] --> Obs["2. npm run start:obs<br/>(Enciende NestJS apuntando a Loki local)"]
        Obs --> Consola2["Terminal con colores"]
        Obs --> Archivos2["Archivos JSON en ./logs/"]
        Obs --> LokiLocal["Loki Local (localhost:3100)<br/>Lotes cada 5 seg"]
        LokiLocal --> GrafUI["Grafana UI (http://localhost:3000)"]
    end
```

### ¿Qué hace exactamente cada comando?

| Comando | Qué hace por debajo | Cuándo usarlo |
|---|---|---|
| `npm run start:dev` | Arranca NestJS normal (`LOKI_ENABLED` apagado). | Cuando solo estás programando endpoints y te basta con mirar la terminal o `logs/`. |
| `npm run obs:up` | Ejecuta `docker compose -f docker-compose.observability.yml up -d`. Levanta en segundo plano `hz-loki` (`:3100`), `hz-prometheus` (`:9090`) y `hz-grafana` (`:3000`) con los *datasources* ya conectados. | **Paso 1** cuando quieras usar Grafana en tu Mac. (Si ya estaban encendidos, no hace nada y tarda 0s). |
| `npm run start:obs` | Arranca NestJS con `--watch` inyectando variables temporales solo para esa terminal: `LOKI_ENABLED=true LOKI_HOST=http://localhost:3100 LOKI_USER= LOKI_API_KEY=`. | **Paso 2** para que tu API local empiece a enviar todos los logs a tu contenedor `hz-loki` sin tocar tu `.env` de producción. |
| `npm run obs:down` | Apaga los contenedores de Loki, Prometheus y Grafana (`docker compose down`), **conservando** tus logs e historial en los volúmenes de Docker para la próxima vez. | Cuando termines tu sesión y quieras liberar RAM de Docker en tu Mac. |

> **Tip:** Si algún día quieres **borrar de cero** todos los logs viejos guardados en tu Loki/Grafana local para empezar limpio, corre:
> ```bash
> docker compose -f docker-compose.observability.yml down -v
> ```
> *(La `-v` elimina los volúmenes de datos locales).*

### Rutina paso a paso para una sesión de Observabilidad

1. **Encender contenedores:** `npm run obs:up` (verifica con `docker ps` que `hz-loki`, `hz-prometheus` y `hz-grafana` digan `Up`).
2. **Encender tu API conectada a Loki:** `npm run start:obs` *(si ya tenías un `npm run start:dev` corriendo en otra pestaña, ciérralo primero con `Ctrl + C` para liberar el puerto `3001`)*.
3. **Abrir Grafana:** Entra a `http://localhost:3000` → menú izquierdo **Explore** (ícono de brújula 🧭) → verifica arriba a la izquierda **Loki** y a la derecha modo **Code**.
4. **Regla de los 5 segundos:** Recuerda que `winston-loki` envía camiones cada **5 segundos** (`interval: 5`). Después de hacer una petición a tu API, espera 5 segundos antes de darle a **Run query** (`Shift + Enter`).
5. **Al terminar el día:** `Ctrl + C` en la terminal de tu API (eso dispara además el `OnApplicationShutdown` vaciando el último lote a Loki) y `npm run obs:down`.

---

## 2. Anatomía Rápida de LogQL (Para no memorizar a ciegas)

Toda consulta en Loki se construye de izquierda a derecha como un embudo en **3 etapas**:

```text
{app="hz-server-api", level="error"}   | json   | statusCode >= 500 and path != "/health"
└────────────── 1 ─────────────────┘   └──2──┘  └────────────────── 3 ──────────────────┘
```

1. **Selector de Etiquetas `{...}` (Obligatorio):** Busca en el índice ultra-rápido de Loki. Solo existen 3 etiquetas de baja cardinalidad en tu app:
   * `app="hz-server-api"`
   * `environment="development"` (o `"production"` en Grafana Cloud)
   * `level="error"` (o `"warn"`, `"info"`, `"http"`, `"debug"`, `"verbose"`)
2. **Parser `| json`:** Abre cada línea JSON y convierte todas tus propiedades (`requestId`, `userId`, `code`, `durationMs`, `statusCode`, `path`, `route`, `ip`, `context`, `trace`) en columnas listas para filtrar.
3. **Filtros de campos y texto:**
   * Igualdad exacta de campo: `| requestId="abc"` o `| code!="NEST_HTTP_EXCEPTION"`
   * Comparación numérica: `| durationMs > 200` o `| statusCode >= 400`
   * Buscar texto crudo antes o después del JSON: `|= "ENOENT"` (contiene) o `!= "Bootstrap"` (no contiene) o `|~ "login|register"` (expresión regular).

---

## 3. Recetario de Comandos LogQL para Errores y Auditoría

### A. Investigación de Errores y Crashes (`5xx`)

#### 1. Ver todos los errores críticos (`error`) con sus campos desplegables
```logql
{app="hz-server-api", level="error"} | json
```
*Úsalo como primera parada cuando algo falló. Haz clic en cualquier fila para ver `code`, `trace` (con `Caused by:`) y `requestId`.*

#### 2. Buscar un código de error de dominio específico (`AppError.code`)
```logql
{app="hz-server-api"} | json | code="TASK_FS_ERROR"
```
*(Prueba también con `AUTH_INVALID_TOKEN`, `AUTH_INVALID_CREDENTIALS`, `CARD_NOT_FOUND`, `HEARTHSTONE_DB_ERROR`).*

#### 3. Buscar por texto dentro del Stack Trace o la causa raíz (`Caused by`)
```logql
{app="hz-server-api", level="error"} |= "ENOENT" | json
```
*Tip Senior: Poner `|= "ENOENT"` **antes** de `| json` hace que Loki descarte a velocidad luz las líneas que no contienen esa palabra sin siquiera gastar CPU parseando su JSON.*

#### 4. Ranking (Top) de qué códigos de error están ocurriendo más en la última hora
```logql
topk(10, sum by (code) (count_over_time({app="hz-server-api"} | json | code != "" [1h])))
```

---

### B. Auditoría Forense (Rastrear Peticiones, Usuarios e Intrusos)

#### 5. Radiografía completa de UNA petición de punta a punta (`requestId`)
Cuando el frontend o un cliente recibe un error con `"requestId": "..."`, pega ese ID aquí:
```logql
{app="hz-server-api"} | json | requestId="PEGA-AQUI-EL-REQUEST-ID"
```
*Te devuelve en orden cronológico **todo** lo que tocó esa petición: servicios, eventos de `EventEmitter2` (`TaskCreatedListener`), errores del filtro y la línea final `HTTP` con cuánto tardó.*

#### 6. Auditar toda la actividad de un usuario autenticado (`userId`)
```logql
{app="hz-server-api"} | json | userId="PEGA-AQUI-ID-O-EMAIL"
```
*Gracias a que `AuthGuard` guarda el usuario en `AsyncLocalStorage`, verás cada acción y cada endpoint que tocó ese usuario.*

#### 7. Auditoría de Seguridad: Intentos de intrusión o fallos de autenticación (`401` / `403`)
```logql
{app="hz-server-api", level="warn"} | json | code =~ "AUTH_.*"
```
*Despliega las líneas o mira las líneas `context="HTTP"` con el mismo `requestId` para ver desde qué **`ip`** y **`userAgent`** están intentando entrar sin permiso.*

#### 8. Detectar IPs sospechosas (Ranking de IPs generando más errores `4xx`)
```logql
topk(10, sum by (ip, statusCode) (count_over_time({app="hz-server-api"} | json | context="HTTP" | statusCode >= 400 and statusCode < 500 [1h])))
```
*Si alguien está escaneando rutas o haciendo fuerza bruta contra `/api/auth/login`, su IP saldrá disparada en el puesto #1.*

---

### C. Auditoría de Rendimiento y Salud HTTP

#### 9. Cazar endpoints lentos (Cuellos de botella)
```logql
{app="hz-server-api", level="http"} | json | context="HTTP" | durationMs > 500
```
*(En local puedes probar con `durationMs > 1` para ver resultados rápidos; en producción `> 500` o `> 1000` caza consultas lentas a Mongo o scraping pesado).*

#### 10. Gráfica de errores `4xx` por ruta en el tiempo
```logql
sum by (path, statusCode) (count_over_time({app="hz-server-api"} | json | context="HTTP" | statusCode >= 400 and statusCode < 500 [$__auto]))
```
*(`$__auto` ajusta automáticamente el tamaño de las barras según el zoom de tiempo que elijas arriba a la derecha en Grafana).*

#### 11. Tráfico por estado HTTP (`200` vs `4xx` vs `5xx`)
```logql
sum by (statusCode) (count_over_time({app="hz-server-api"} | json | context="HTTP" [$__auto]))
```

#### 12. Aislar los logs de un solo módulo o servicio (`context`)
```logql
{app="hz-server-api"} | json | context="JobOfferAiService"
```
*(Valores útiles de `context`: `"Bootstrap"`, `"HTTP"`, `"AllExceptionsFilter"`, `"TaskCreatedListener"`, `"HearthstoneService"`, `"JobOfferAiService"`).*

---

## 4. Checklist Rápido si "No aparecen logs en Grafana"

1. **¿Arrancaste con `npm run start:obs`?** Si arrancaste con `npm run start:dev`, Loki está apagado a propósito.
2. **¿Pasaron 5 segundos?** Espera 5s tras el `curl` antes de refrescar la consulta.
3. **¿El reloj de Grafana cubre el momento actual?** Arriba a la derecha asegúrate de que diga **`Last 15 minutes`** o **`Last 1 hour`** (y no una fecha fija de ayer).
4. **¿Están vivos los contenedores?** Corre `docker ps` y verifica que `hz-loki` y `hz-grafana` estén `Up`.
