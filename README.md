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

El cerebro ya está: un grafo LangGraph de cajitas donde la IA entiende el
lenguaje natural del mesero o del admin, y el código es el que toca la base de
datos y arma la respuesta. El canal de línea de comandos (CLI) está listo para
probarlo hoy mismo.

Pendiente: el canal de Telegram (webhook) y el tablero del cocinero (web).

Las especificaciones de gestión (alta/baja de meseros y productos) ya existen.
Los reportes de la dueña (corte de caja) siguen pendientes — no se diseñan
sobre data que todavía no existe.

## Specs

- [`specs/GENERAL.md`](specs/GENERAL.md) — descripción general, actores y features
- [`specs/base_de_datos.md`](specs/base_de_datos.md) — RethinkDB (órdenes, productos, meseros) y Redis (contexto efímero)
- [`specs/topologia_ai.md`](specs/topologia_ai.md) — la idea de las cajitas: cómo fluye un mensaje por el cerebro

Features escenario por escenario:

- [`specs/features/mesero.md`](specs/features/mesero.md)
- [`specs/features/admin.md`](specs/features/admin.md)
- [`specs/features/cocinero.md`](specs/features/cocinero.md)

## Cómo correr

### Infraestructura

```bash
docker compose up -d
python3.13 -m venv venv
./venv/bin/pip install -r requirements.txt
./venv/bin/python -m taqueria.db.setup
```

### Variables de entorno

| Variable | Obligatoria | Default | Descripción |
|---|---|---|---|
| `ADMIN_PHONE` | sí | — | Número de teléfono de la dueña (e.g. `+521555000000`) |
| `BRAIN_MODEL` | no | `deepseek:deepseek-chat` | Modelo LangChain a usar |
| `DEEPSEEK_API_KEY` | si usas DeepSeek | — | API key del proveedor del modelo |

### Ejemplos con el CLI

**Como admin — dar de alta un producto:**

```bash
./venv/bin/python -m taqueria.channels.cli --chat $ADMIN_PHONE \
  "da de alta el producto taco de asada"
```

**Como admin — registrar un mesero:**

```bash
./venv/bin/python -m taqueria.channels.cli --chat $ADMIN_PHONE \
  "da de alta al mesero +521555000001"
```

**Como mesero — tomar una orden y pedir la cuenta (modo REPL):**

```bash
./venv/bin/python -m taqueria.channels.cli --chat +521555000001
> mesa 1, 2 de asada sin cebolla
> la cuenta de la mesa 1
```

### Tests

```bash
./venv/bin/python -m pytest -q
```

## Estructura del repo

```
specs/          especificaciones (GENERAL, base_de_datos, topologia_ai, features/)
taqueria/
  brain/        grafo LangGraph: clasificar → extraer → actuar
  services/     lógica de negocio (órdenes, productos, meseros)
  db/           acceso a RethinkDB y Redis; setup inicial
  channels/     puntos de entrada (cli.py; telegram pendiente)
tests/          pruebas con pytest
```

## License

This project is licensed under the Beerware License (Revision 42).

You can do whatever you want with this code. If we meet some day, and you
think this stuff is worth it, you can buy me a beer (or a coffee) in return.

☕ Support via Ko-fi: [ko-fi.com/waifu_engineer](https://ko-fi.com/waifu_engineer)

See [LICENSE](LICENSE) for the full license text.
