# Arquitectura

## La idea en una línea

Todo vive en una sola cuenta de Cloudflare, en el plan gratuito y sin
tarjeta: un Worker en Node (TypeScript) recibe a Telegram, corre el cerebro y
sirve el tablero; la base es SQLite (D1); un Durable Object llamado "Cocina"
le empuja las comandas a la tablet por WebSocket.

```
 Telegram ──webhook──▶ Worker ──▶ cerebro (LangGraph.js + DeepSeek)
                         │  │
                         │  └──▶ D1 (SQLite): productos, meseros, órdenes, comandas…
                         │
                         └──▶ Durable Object "Cocina" ──WebSocket──▶ tablet del cocinero
                                                                    (HTMX, servida por el
                                                                     mismo Worker)
```

## Por qué así

- **Un solo proveedor, costo cero.** El negocio no invierte en servidores. El
  plan Free de Cloudflare no pide tarjeta y alcanza de sobra para un puesto.
- **Nada propietario en los datos.** D1 es SQLite: las tablas son SQL normal
  y se exportan con `wrangler d1 export` a un `.sql` que cualquier SQLite o
  Postgres puede leer. Si mañana el negocio se muda a un VPS, se lleva el
  archivo.
- **Sin polling.** La tablet no pregunta cada 5 segundos si hay algo nuevo:
  mantiene un WebSocket abierto y el servidor le avisa. Mientras nadie pide
  nada, el Durable Object hiberna y no gasta.
- **Sin frameworks pesados.** El tablero es HTML con HTMX. El servidor manda
  pedacitos de HTML y HTMX los acomoda; no hay JavaScript propio para pintar
  cards.

Alternativas que se descartaron en el camino: RethinkDB + Redis (había que
pagar dónde correrlos), un VPS (cuesta, aunque sea poco), Firebase y Google
Cloud (piden tarjeta para el webhook), Web Push (pide instalar como PWA en
iPad) y un grupo de Telegram como tablero (la UX de la cocina se queda corta).

---

## Piezas

### Worker

Un solo Worker atiende todo. Las rutas:

| Ruta | Quién la usa | Qué hace |
|---|---|---|
| `POST /telegram` | Telegram | Webhook del bot. Verifica el header secreto, corre el cerebro y contesta en la misma respuesta HTTP. |
| `GET /sesion` | tablet | Si la cookie del día es válida, regresa el tablero; si no, el formulario del código. |
| `POST /entrar` | tablet | Recibe el código del día y deja la cookie. |
| `GET /ws` | tablet | Abre el WebSocket hacia el Durable Object "Cocina". Solo con cookie válida. |
| `POST /comandas/:id/despachar` | tablet | La X grandota. |
| `POST /comandas/:id/deshacer` | tablet | Deshacer el último despacho. |
| `POST /dev/chat` | desarrollo | Habla con el cerebro sin Telegram. Solo existe si `DEV_CHAT=1`. |

Todo lo demás (la página, el CSS, `htmx.min.js`) son **Static Assets**: la
carpeta `public/` se sube junto con el Worker y Cloudflare la entrega directo
desde su red sin despertar el código. Esas peticiones son gratis y no cuentan
contra el límite diario.

La URL pública es `https://taqueria.<subdominio>.workers.dev`, con HTTPS
incluido. El dominio propio es opcional y se puede poner después.

### Cerebro

La misma topología de cajitas de [topologia_ai.md](topologia_ai.md), portada
a LangGraph.js: clasificar → extraer → actuar, a lo sumo dos llamadas al
modelo por mensaje, respuestas con plantillas. El modelo es DeepSeek
(`deepseek-chat`) vía `@langchain/deepseek`, con salidas estructuradas
validadas con Zod.

Los grafos se compilan **una sola vez** al cargar el Worker, no en cada
mensaje. La base de datos y el modelo le llegan a cada nodo en la
configuración de la invocación (`configurable`), así el grafo es el mismo
para todas las peticiones y las pruebas le pasan un modelo simulado.

Los nodos de acción, además de la respuesta, devuelven la lista de comandas
que cambiaron (nueva, actualizada, quitada). El Worker usa esa lista para
avisarle a la cocina.

### Base de datos (D1)

SQLite administrado. El detalle de las tablas está en
[base_de_datos.md](base_de_datos.md). Lo que antes vivía en Redis (la orden
activa del mesero y los ítems sin mesa) ahora es una tabla con columna de
expiración: se lee solo si no ha vencido.

D1 no tiene transacciones interactivas; las operaciones que tocan varias
tablas van en un `batch`, que sí es atómico.

### Durable Object "Cocina"

Hay una sola instancia (`idFromName("cocina")`). Guarda las conexiones
WebSocket de las tablets usando la API de hibernación: mientras no hay
mensajes, el objeto se duerme y no cobra tiempo.

- **Al conectar** (o reconectar después de perder el wifi), le manda a la
  tablet el tablero completo leído de D1. Así el tablero nunca pierde
  comandas.
- **Cuando el Worker le avisa** de un cambio, reenvía el pedacito de HTML a
  todas las tablets conectadas.

No guarda nada propio: la verdad está en D1.

### Tablero del cocinero

`public/index.html` carga HTMX y su extensión `ws`. Pide `/sesion`; si hay
cookie, aparece el tablero y se conecta a `/ws`.

Cada mensaje del WebSocket son fragmentos con `hx-swap-oob`:

- Comanda nueva: `<div hx-swap-oob="beforeend:#tablero">…card…</div>` (se
  cuelga al final de la fila).
- Comanda corregida: la card completa con su `id`, que reemplaza a la vieja.
- Comanda despachada o vaciada: `<div id="comanda-12" hx-swap-oob="delete">`.
- Estado completo: `<div id="tablero" hx-swap-oob="true">…todas…</div>`.

La X grandota es un `hx-post` a `/comandas/:id/despachar` sin swap: la card
desaparece porque el servidor avisa por el WebSocket a todas las tablets.
Después aparece un botón "Deshacer" para la última despachada.

### Comandas

Una **orden** es la cuenta de una mesa; una **comanda** es el papelito que
va a la cocina. Una orden puede tener varias comandas:

- Si la mesa pide algo más y su comanda sigue pendiente, el ítem se suma a
  esa misma card.
- Si la comanda ya se despachó, se abre una comanda nueva solo con lo nuevo
  (ver "Ítem agregado a una orden ya despachada" en
  [features/cocinero.md](features/cocinero.md)).
- Quitar un ítem actualiza la card; si la comanda se queda vacía, la card
  desaparece.

### Telegram

El bot recibe todo por webhook en `POST /telegram`. Telegram manda el header
`X-Telegram-Bot-Api-Secret-Token`, que tiene que coincidir con el secreto
configurado; si no, se ignora.

La respuesta al mesero va **en la misma respuesta HTTP del webhook**
(`{"method": "sendMessage", …}`), así el Worker no necesita el token del bot
ni hace llamadas de salida para contestar.

**Telegram no da el número de teléfono.** Solo da un id de usuario. Por eso,
la primera vez el bot le pide al usuario que comparta su contacto con un
botón; si el contacto es suyo, se guarda la relación id de Telegram →
teléfono y desde ahí el cerebro sigue funcionando con teléfonos, igual que
antes.

Los números de México se guardan sin el `1` viejo de celular
(`+52 1 81…` → `+5281…`), porque así los manda Telegram.

Cada `update_id` se anota para no procesar dos veces el mismo mensaje si
Telegram reintenta.

Mensajes de voz: todavía no (el bot avisa que por ahora solo lee texto).

### Seguridad del tablero: código del día

- La dueña o cualquier número registrado le escribe `/codigo` al bot.
- El código son 6 dígitos que salen de un HMAC del secreto con la fecha en
  `America/Monterrey`. No se guarda en ningún lado y cambia solo a la
  medianoche local.
- La tablet lo escribe una vez. El Worker deja una cookie firmada,
  `HttpOnly`, `Secure` y `SameSite=Strict`, que vence esa misma medianoche.
- El WebSocket y la X grandota solo funcionan con esa cookie (y el WebSocket
  revisa además que el `Origin` sea el mismo sitio).
- 5 códigos equivocados desde la misma IP la bloquean 15 minutos.

---

## Límites del plan Free que importan

| Servicio | Límite | Cómo nos afecta |
|---|---|---|
| Workers | 100 000 peticiones/día | Cada mensaje de Telegram, cada despacho y cada conexión de la tablet cuenta una. Un puesto no llega ni a mil. |
| Workers | 10 ms de CPU por petición | Esperar a DeepSeek no cuenta; armar el grafo sí, por eso se compila una vez. Es el primer riesgo a medir en producción. |
| Workers | 3 MB de código comprimido | LangGraph.js + LangChain caben, pero hay que vigilarlo. |
| Static Assets | ilimitado | La página y HTMX no cuentan. |
| D1 | 5 M filas leídas y 100 000 escritas por día; 5 GB | Hay índices en lo que el tablero consulta. Si se pasa, D1 deja de responder hasta la medianoche UTC (6 PM en Monterrey). |
| Durable Objects | 100 000 peticiones/día, solo los respaldados por SQLite | Los mensajes que salen hacia la tablet no se cobran; los que entran, 20 a 1. Hibernando no gasta tiempo. |

---

## Configuración

Variables en `wrangler.toml`:

| Variable | Descripción |
|---|---|
| `ADMIN_PHONE` | Número de la dueña, como lo manda Telegram (`+5281…`). |
| `BRAIN_MODEL` | Modelo de DeepSeek; por defecto `deepseek-chat`. |
| `BILL_CLOSES_ORDER` | `"false"` (default): pedir la cuenta solo manda el desglose y la orden se cierra cuando el mesero avisa "ya pagó la mesa X". `"true"`: pedir la cuenta también cierra la orden, como antes. |
| `BUSINESS_DAY_START_HOUR` | Hora local en que empieza la jornada del corte de caja; por defecto `"6"` (de 6:00 AM a 5:59 AM del día siguiente), para que el corte que se pide a las 2 AM sea el de la noche que acaba de terminar. |

Secretos (`wrangler secret put NOMBRE`; en local van en `.dev.vars`):

| Secreto | Descripción |
|---|---|
| `DEEPSEEK_API_KEY` | API key de DeepSeek. |
| `TELEGRAM_WEBHOOK_SECRET` | Lo que Telegram manda en el header secreto. Se elige al registrar el webhook. |
| `CODE_SECRET` | Semilla del código del día y de la cookie. Si se cambia, todas las tablets tienen que volver a entrar. |

El token del bot solo se usa una vez, a mano, para registrar el webhook (ver
el README).

## Respaldo y portabilidad

```bash
npx wrangler d1 export taqueria --remote --output respaldo.sql
```

El archivo es SQL plano. Se puede cargar en un SQLite local
(`sqlite3 taqueria.db < respaldo.sql`) o adaptar a Postgres si el negocio se
muda.

## Pruebas

Vitest corriendo dentro del runtime de Workers (`@cloudflare/vitest-plugin`),
con D1 y el Durable Object reales en local. El modelo de lenguaje nunca se
llama: las pruebas le pasan al cerebro un modelo simulado que regresa la
salida estructurada que daría DeepSeek en cada caso, validada con el mismo
esquema Zod.
