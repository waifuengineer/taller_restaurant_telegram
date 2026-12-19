# Topología del cerebro de IA

## El canal es solo transporte

El sistema tiene una entrada única: un identificador de chat y un texto. Lo
que salga al otro lado es también texto. Nada más cruza esa frontera.

El canal de producción es Telegram: un webhook que recibe el update, averigua
de quién es la cuenta de Telegram (la dueña o qué mesero) y pone en el mismo
punto de entrada quién habla y el texto. Para desarrollo hay además `npm run chat`, que habla
con el mismo punto de entrada sin Telegram. **El cerebro no sabe,
ni le importa, qué canal lo llama.** El canal solo transporta; no decide nada.

---

## Despacho por rol (sin IA)

Antes de llegar a cualquier modelo de lenguaje, el sistema resuelve quién
está hablando:

- Si la cuenta de Telegram es la de la dueña, el mensaje va al **cerebro del
  admin**.
- Si la cuenta está ligada a un mesero (entró con su código de invitación), va
  al **cerebro del mesero**.
- Cualquier otra cuenta no llega al cerebro: la primera vez se le pide el
  código y después solo se le contesta si manda uno (ver ARQUITECTURA.md).
  Ningún modelo de lenguaje se invoca.

Este despacho es lógica de código puro. No hay prompt que decida el rol.

---

## La idea de las cajitas (la IA entiende, el código ejecuta)

El cerebro sigue el principio del taller: la IA entiende el lenguaje natural
del mesero o del admin, pero **el código es el que toca la base de datos y
arma la respuesta**. Las respuestas que el mesero recibe son plantillas en
español, no texto generado libre por el modelo.

Cada turno pasa por una secuencia de cajitas:

1. **Clasificar** — un modelo lee el mensaje y dice de qué tipo es. Nada más.
2. **Extraer** — otro modelo (o el mismo, en una segunda llamada) lee el
   mensaje junto con el contexto necesario (por ejemplo, el catálogo de
   productos) y saca los datos estructurados: qué se pidió, con qué
   modificadores, para qué clave.
3. **Actuar** — código puro: valida las reglas, escribe o lee la base de
   datos, y construye la respuesta con una plantilla.

Esta separación hace que el costo sea predecible y bajo: **a lo sumo dos
llamadas al modelo por mensaje**, independientemente de cuán complejo sea el
texto del mesero.

---

## Intenciones del mesero

El clasificador reconoce cinco intenciones:

- **Ordenar** — el mesero está añadiendo ítems a una orden (nueva o existente).
- **Quitar** — el mesero quiere eliminar algo de una orden abierta.
- **Cuenta** — el mesero pide el desglose de una orden. Por default la orden
  sigue abierta; si el setting `BILL_CLOSES_ORDER` está en `"true"`, pedir la
  cuenta también la cierra.
- **Pagó** — el mesero avisa que la mesa ya pagó. Cierra la orden y la mesa
  queda lista para reciclarse.
- **Otro** — cualquier mensaje que no encaje. La cajita de acción responde con
  una plantilla pidiendo aclaración, sin llamar a un extractor.

"Otro" es la válvula de escape: el sistema nunca inventa una intención.

---

## Intenciones del admin

El clasificador del admin reconoce ocho intenciones:

- **Alta de mesero** — por nombre; el bot regresa su código de invitación
  (8 dígitos, un solo uso, vence en 72 horas).
- **Código nuevo** — otro código para un mesero que ya existe; el anterior
  deja de servir.
- **Baja de mesero** — por nombre.
- **Ver meseros** — la lista, con quién todavía no entra o tiene el código
  vencido.
- **Alta de producto** — agregar un producto al catálogo, con su precio si lo
  dice.
- **Precio** — ponerle o cambiarle el precio a un producto que ya existe. El
  extractor recibe el catálogo para devolver el id del producto, igual que el
  del mesero.
- **Corte** — el corte de caja de una jornada. El extractor solo saca la fecha
  (recibe la fecha de hoy para resolver "ayer"); las sumas las hace el código.
- **Otro** — válvula de escape, misma lógica que en el mesero.

---

## Estado sin memoria entre turnos

El grafo no tiene checkpointer: cada mensaje arranca desde cero. Todo lo que
el mesero "recuerda" entre un mensaje y el siguiente está externalizado en la
tabla `waiter_context`, con vencimiento de 5 minutos:

- La **orden activa**: qué orden está en mano para no tener que repetir la
  clave en cada mensaje.
- Los **ítems pendientes de clave**: los ítems que el mesero mandó sin decir
  todavía a qué mesa van.

Esto mantiene el grafo simple y reproducible: con el mensaje entrante y el
contexto del mesero en ese instante, cualquier turno puede repetirse. Las
instantáneas de la tabla `turns` guardan exactamente esa información para
depuración (ver [base_de_datos.md](base_de_datos.md)).

El grafo se compila una vez al cargar el Worker. La base de datos y el modelo
le llegan a cada cajita en la configuración de la invocación; así las pruebas
le pasan un modelo simulado que regresa la salida estructurada que daría el
LLM (ver [ARQUITECTURA.md](ARQUITECTURA.md)).

---

## Avisos a la cocina

Las cajitas de acción que tocan una orden también dicen qué comandas
cambiaron: una nueva, una actualizada o una que se quedó vacía. El cerebro
regresa esa lista junto con la respuesta, y el Worker se la pasa al Durable
Object "Cocina" para que la tablet se actualice al instante.

---

## Flujo de aclaración: orden sin clave

Cuando el mesero manda ítems pero no dice a qué mesa corresponden y no hay
orden activa, el extractor devuelve los ítems sin clave. La cajita de acción
los guarda en `waiter_context` como pendientes y responde: "¿Para qué mesa u orden es?"

El siguiente mensaje del mesero puede traer solo la clave. La cajita de acción
detecta que hay ítems pendientes y crea la orden en ese momento. Así el mesero
no pierde lo que ya dictó y el sistema no inventa claves.

---

## Referencias

- Ciclo de vida de órdenes, catálogo y tablas: [base_de_datos.md](base_de_datos.md)
- Features del mesero: [features/mesero.md](features/mesero.md)
- Features del admin: [features/admin.md](features/admin.md)
