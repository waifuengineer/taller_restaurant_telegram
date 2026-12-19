# Base de datos

## Un solo almacén: SQLite (D1)

Todo vive en una base SQLite administrada por Cloudflare (D1). El esquema
está en [`migrations/`](../migrations/) y se aplica con
`wrangler d1 migrations apply`.

Antes había dos almacenes: RethinkDB para lo durable y Redis para lo que
dura minutos. Ahora los dos viven en SQLite: lo efímero es una tabla con
columna de vencimiento que se lee solo si no ha vencido (ver
[ARQUITECTURA.md](ARQUITECTURA.md) para el porqué).

Las fechas se guardan como milisegundos desde 1970.

---

## Información durable

### `products` — catálogo de productos

Cada entrada representa un producto que el local tiene disponible para ordenar.
Tiene un identificador generado automáticamente, un nombre (guardado en
minúsculas y único dentro del catálogo para evitar duplicados), una descripción
opcional, el precio y la fecha de creación.

El **precio** se guarda en centavos (entero: $18.50 es 1850) para no pelear
con decimales. Puede estar vacío: un producto sin precio se puede ordenar,
pero la cuenta lo marca "sin precio" y no lo suma. La dueña lo pone al dar de
alta el producto o después ("el pastor a 20").

El catálogo es el contrato entre el mesero y el sistema: si un producto no
está aquí, no se puede ordenar. Los meseros no administran el catálogo; eso es
responsabilidad de la dueña (ver [features/admin.md](features/admin.md)).

### `waiters` — meseros

Cada mesero tiene un id, un **nombre** (único sin importar mayúsculas ni
acentos, gracias a `name_key`: "Ángel" y "angel" son el mismo; con él la
dueña lo da de baja o le pide un código nuevo) y, cuando ya entró, el **id
de su cuenta de Telegram**. Mientras no entra tiene un **código de
invitación** de 8 dígitos y la fecha en que vence (72 horas después de
darlo). Al usarlo, el código se borra: sirve una sola vez. Nadie se
identifica por teléfono, porque Telegram no lo da.

### `admins` — la cuenta de la dueña

El id de Telegram de la dueña. Hay una sola fila: cuando ella escribe el
secreto `ADMIN_CODE` desde otro teléfono, la fila se reemplaza.

### `telegram_strangers` — cuentas a las que ya se les pidió el código

Para pedirle el código a una cuenta desconocida una sola vez y después no
contestarle hasta que mande uno. Se borra cuando entra.

### `orders` — órdenes

Es el corazón del sistema: la cuenta de una mesa. Cada orden tiene:

- **Identificador** generado automáticamente.
- **Clave (label)**: texto libre que el mesero elige ("mesa 1", "juan", "orden
  7"). Se normaliza a minúsculas con espacios colapsados. Las claves son
  **reutilizables**: una vez cerrada una orden, la misma clave puede usarse para
  una orden nueva.
- **Id del mesero** que la abrió.
- **Estado**: abierta o cerrada. Una orden cerrada es definitiva — no se
  reabre.
- **Fechas** de creación y de cierre. La de cierre es la del cobro: el corte de
  caja cuenta cada venta en la jornada en que se cobró. Hay un índice por
  estado y fecha de cierre para que el corte no lea toda la tabla.

Un índice único sobre la clave, solo para las órdenes abiertas, hace que la
base misma impida dos órdenes abiertas con la misma clave.

### `order_items` — lo que se pidió

Cada fila es una unidad: si la mesa pide dos tacos de asada, hay dos filas
idénticas, no una con cantidad 2. Cada una registra la orden, la comanda en
la que salió a la cocina, el producto con su identificador, su nombre y su
**precio unitario al momento de captura**, y los modificadores que pidió el
comensal ("sin cebolla", "con todo").

Copiar el precio al ítem es a propósito: si la dueña sube el pastor mañana,
las cuentas de hoy (y el corte de caja) siguen diciendo lo que se cobró.

### `tickets` — comandas

Una comanda es el papelito que ve el cocinero: una card en el tablero. Una
orden puede tener varias:

- Mientras la comanda está **pendiente**, lo que la mesa pida de más se suma
  a esa misma comanda.
- Cuando el cocinero la **despacha** (la X grandota), lo que se pida después
  sale en una comanda nueva solo con eso.
- Si al quitar ítems una comanda pendiente se queda vacía, se borra.
- Deshacer un despacho la regresa a pendiente.

Guarda la orden, la clave (para pintar la card), el estado (pendiente o
despachada) y las fechas de creación y despacho. Hay un índice por estado,
que es lo que consulta el tablero.

#### Invariantes del ciclo de vida

- En todo momento hay **a lo sumo una orden abierta por clave**. No pueden
  existir dos órdenes abiertas con la misma clave al mismo tiempo.
- Una orden **nace con clave y al menos un ítem**. No se abre una orden vacía.
- El cierre ocurre cuando el mesero avisa que la mesa **ya pagó**. Pedir la
  cuenta solo manda el desglose, salvo que el setting `BILL_CLOSES_ORDER`
  esté en `"true"`: entonces pedir la cuenta también cierra (ver
  [ARQUITECTURA.md](ARQUITECTURA.md)). Cerrar es **irreversible**: el estado
  pasa de abierta a cerrada y no vuelve atrás. Sobre una orden vacía no se
  genera cuenta.
- Una vez cerrada, su clave queda libre. Si llegan comensales nuevos a la
  misma mesa y ordenan, se crea una orden nueva con esa clave — **las órdenes
  anteriores no se tocan**.
- Todo producto capturado en un ítem **debe existir en el catálogo**. Si el
  mesero pide algo que no está, el bot lo avisa y no captura nada.
- Cerrar la cuenta no despacha comandas: la cocina las cierra por su lado.

### `turns` — instantáneas de turno

Cada mensaje que pasa por el cerebro de IA genera una instantánea que guarda:
el identificador del chat, el texto recibido, el rol que lo procesó, el estado
inicial y final del grafo (en JSON), y la respuesta enviada.

Estas instantáneas no participan en la conversación: su propósito es poder
**reproducir y depurar** cualquier turno después del hecho, especialmente
durante el taller donde los grafos cambian frecuentemente.

---

## Información que dura minutos

### `waiter_context` — contexto del mesero

Una fila por mesero con vencimiento (`expires_at`). Si ya venció, es como si
no existiera. Cada vez que se escribe, el vencimiento se recorre 5 minutos.

**Orden activa.** Mientras el mesero está tomando una orden, el sistema
recuerda qué orden tiene "en mano" para que los mensajes siguientes sin clave
explícita se sumen automáticamente a esa misma orden. Cada vez que el mesero
toca una orden —sumando ítems, quitando algo, o cambiando de mesa— el
temporizador se reinicia. Cambiar de clave cambia también el puntero.

**Ítems pendientes de clave.** Si el mesero manda ítems pero no dice a qué
mesa u orden corresponden, y tampoco hay una orden activa, el sistema los
guarda en JSON y pregunta: "¿Para qué mesa u orden es?" Cuando llega la clave
en el siguiente mensaje, se crea la orden con los ítems guardados. Si el
mesero nunca manda la clave, vencen solos.

### `telegram_updates` — updates ya procesados

El `update_id` de cada mensaje de Telegram. Si Telegram reintenta el mismo
update, ya está aquí y no se procesa dos veces. Se borran solos al día.

### `login_attempts` — intentos del código del día

Fallos por IP al meter el código del tablero. Al quinto, la IP queda
bloqueada 15 minutos.

---

## Respaldo

```bash
npx wrangler d1 export taqueria --remote --output respaldo.sql
```

Es SQL plano: se carga en cualquier SQLite o se adapta a Postgres.

---

## Referencias

- Arquitectura y límites del plan gratuito: [ARQUITECTURA.md](ARQUITECTURA.md)
- Flujo del mesero: [features/mesero.md](features/mesero.md)
- Tablero del cocinero: [features/cocinero.md](features/cocinero.md)
- Administración de catálogo y meseros: [features/admin.md](features/admin.md)
- Topología del cerebro de IA: [topologia_ai.md](topologia_ai.md)
