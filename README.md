# Taller: sistema de comandas por Telegram para un puesto de tacos

Este es un taller de waifuengineer.dev puedes ver los videos en:

- https://waifuengineer.dev
- https://www.tiktok.com/@waifu_engineer
- proximamente en youtube

## El proyecto

Un sistema de comandas para un puesto de comida callejera, con una
particularidad: vive en Telegram. El mesero escribe o dicta la orden en
lenguaje natural ("mesa uno, tres de asada, dos tortas") y una IA la
interpreta y la mete a la cola. El cocinero despacha desde un tablero web en
una tablet — cards tipo post-it que cierra con una equis grandota. Y el dolor
que justifica todo: el corte de caja, que hoy la dueña hace sumando papelitos
de madrugada.

El taller sigue el método specs-first: antes de programar nada, el sistema se
describe en especificaciones escritas en Gherkin (ver [`specs/`](specs/)),
escenario por escenario, de forma descriptiva — no prescriptiva.

## Estado

🚧 **Proyecto en curso.**

Todo corre en Cloudflare, en el plan gratuito y sin tarjeta:

- **Cerebro**: un grafo LangGraph.js de cajitas donde la IA entiende el
  lenguaje natural del mesero o del admin, y el código es el que toca la base
  de datos y arma la respuesta.
- **Telegram**: webhook al Worker.
- **Tablero del cocinero**: una página con HTMX que recibe las comandas al
  instante por WebSocket (Durable Object "Cocina"). Se entra con un código
  del día que el bot da con `/codigo`.
- **Base**: SQLite (D1).

El cerebro funciona con DeepSeek, GPT o Gemini, y la voz con GPT o Gemini:
eliges el modelo en una variable y pones su llave.

Pendiente: las gráficas, márgenes y la sugerencia de cuánta carne comprar,
para cuando haya semanas de datos.

## Specs

- [`specs/GENERAL.md`](specs/GENERAL.md) — descripción general, actores y features
- [`specs/ARQUITECTURA.md`](specs/ARQUITECTURA.md) — Cloudflare Workers + D1 + Durable Object, límites del plan Free, seguridad del tablero
- [`specs/base_de_datos.md`](specs/base_de_datos.md) — tablas de SQLite
- [`specs/topologia_ai.md`](specs/topologia_ai.md) — la idea de las cajitas: cómo fluye un mensaje por el cerebro

Features escenario por escenario:

- [`specs/features/mesero.md`](specs/features/mesero.md)
- [`specs/features/admin.md`](specs/features/admin.md)
- [`specs/features/cocinero.md`](specs/features/cocinero.md)

## Cómo correr

Necesitas Node 20 o más nuevo.

```bash
npm install
```

### En local

```bash
cp .env.example .env                # elige TEXT_MODEL / STT_MODEL y pon sus llaves
npm run db:local                    # crea las tablas en el SQLite local
npm run dev                         # http://localhost:8787
```

En `.env` pon `ADMIN_CODE`: un secreto de 12 caracteres o más (por ejemplo
`openssl rand -hex 8`). Con él la dueña se da a conocer con el bot.

Con `npm run dev` corriendo, habla con el cerebro sin Telegram:

```bash
# Como admin: dar de alta un producto con precio, cambiarlo y dar de alta un mesero
npm run chat -- dueña "da de alta el taco de asada a 18"
npm run chat -- dueña "el taco de asada ahora a 20"
npm run chat -- dueña "corte de hoy"
npm run chat -- dueña "da de alta a Juan"

# Como el mesero Juan, en modo REPL
npm run chat -- Juan
> mesa 1, 2 de asada sin cebolla
> la cuenta de la mesa 1
> ya pagó la mesa 1
```

El tablero está en http://localhost:8787. El código del día lo da el bot con
`/codigo`; en local sale con `npm run chat -- dueña /codigo`.

### Pruebas

```bash
npm test
```

Corren dentro del runtime de Workers con D1 y el Durable Object locales. El
LLM nunca se llama: cada prueba le da al cerebro la salida estructurada que
daría el modelo, y la voz usa una transcripción simulada.

### Subirlo a Cloudflare

1. Entra a tu cuenta: `npx wrangler login`.
2. Crea la base y copia el `database_id` que te da en `wrangler.toml`:

   ```bash
   npx wrangler d1 create taqueria
   npm run db:remote
   ```

3. Elige `TEXT_MODEL` y `STT_MODEL` en `wrangler.toml` y guarda los secretos:

   ```bash
   npx wrangler secret put OPENAI_API_KEY            # solo las llaves de los modelos que elegiste
   npx wrangler secret put TELEGRAM_BOT_TOKEN        # el de @BotFather, para las notas de voz
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET   # inventa uno largo
   npx wrangler secret put CODE_SECRET               # otro distinto
   ```

4. Sube todo: `npm run deploy`. Te da una URL como
   `https://taqueria.<tu-subdominio>.workers.dev`.
5. Dile a Telegram a dónde mandar los mensajes (el token te lo da @BotFather;
   el secreto es el mismo de `TELEGRAM_WEBHOOK_SECRET`):

   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
     -d url=https://taqueria.<tu-subdominio>.workers.dev/telegram \
     -d secret_token=<TELEGRAM_WEBHOOK_SECRET>
   ```

Nadie se identifica por teléfono (Telegram no lo da). Así entra cada quien:

- **La dueña** le escribe al bot su `ADMIN_CODE` una vez. Si cambia de
  teléfono, lo escribe desde el nuevo y el anterior deja de ser la dueña.
- **Un mesero**: la dueña le dice al bot "da de alta a Juan" y el bot le da un
  código de 8 dígitos. Juan se lo escribe al bot y su Telegram queda ligado.
  El código sirve una vez y vence en 72 horas; si se pierde, "código nuevo
  para Juan" da otro y el anterior deja de servir. "Da de baja a Juan" lo
  quita y "¿quiénes son mis meseros?" los lista.
- **Cualquier otra cuenta**: la primera vez el bot le pide el código; después
  ya no le contesta hasta que mande uno. 5 códigos equivocados la bloquean 15
  minutos.

### Respaldo

```bash
npx wrangler d1 export taqueria --remote --output respaldo.sql
```

### Variables

| Nombre | Dónde | Descripción |
|---|---|---|
| `TEXT_MODEL` | `wrangler.toml` | `deepseek-flash` (default), `gpt-5.4-mini` o `gemini-3.8-flash` |
| `STT_MODEL` | `wrangler.toml` | `gpt-transcribe` (default) o `gemini-3.8-flash` |
| `BILL_CLOSES_ORDER` | `wrangler.toml` | `"true"` hace que pedir la cuenta cierre la orden; por defecto `"false"` y se cierra con "ya pagó la mesa X" |
| `BUSINESS_DAY_START_HOUR` | `wrangler.toml` | Hora en que empieza la jornada del corte (por defecto `"6"`: de 6 AM a 5:59 AM) |
| `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | secreto | Solo las de los modelos que uses |
| `TELEGRAM_BOT_TOKEN` | secreto | Para bajar las notas de voz |
| `TELEGRAM_WEBHOOK_SECRET` | secreto | Lo que Telegram manda en el header secreto del webhook |
| `ADMIN_CODE` | secreto | Con él la dueña se da a conocer con el bot; 12 caracteres o más |
| `CODE_SECRET` | secreto | Semilla del código del día del tablero |
| `DEV_CHAT` | solo `.env` local | `1` habilita `npm run chat` |

## Estructura del repo

```
specs/        especificaciones (GENERAL, ARQUITECTURA, base_de_datos, topologia_ai, features/)
migrations/   esquema de SQLite (D1)
public/       web del cocinero: index.html, estilos, htmx (Static Assets)
src/
  index.ts    entrada del Worker
  app.ts      rutas
  brain/      grafos LangGraph.js: clasificar → extraer → actuar
  services/   lógica de negocio (catálogo, órdenes, comandas, contexto)
  telegram.ts webhook del bot
  access.ts   código del día, cookie y tope de intentos
  cocina.ts   Durable Object que empuja el tablero por WebSocket
  board.ts    HTML de las cards
scripts/      chat.mjs para hablar con el cerebro en local
test/         pruebas con vitest
```

## License

This project is licensed under the Beerware License (Revision 42).

You can do whatever you want with this code. If we meet some day, and you
think this stuff is worth it, you can buy me a beer (or a coffee) in return.

☕ Support via Ko-fi: [ko-fi.com/waifu_engineer](https://ko-fi.com/waifu_engineer)

See [LICENSE](LICENSE) for the full license text.
