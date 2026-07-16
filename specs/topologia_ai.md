# Topología del cerebro de IA

## El canal es solo transporte

El sistema tiene una entrada única: un identificador de chat y un texto. Lo
que salga al otro lado es también texto. Nada más cruza esa frontera.

Hoy el canal es la CLI: un proceso que lee stdin y escribe stdout. Cuando
llegue Telegram, será un webhook que recibe el update y pone en el mismo punto
de entrada el número de teléfono y el texto transcrito. **El cerebro no sabe,
ni le importa, qué canal lo llama.** El canal solo transporta; no decide nada.

---

## Despacho por rol (sin IA)

Antes de llegar a cualquier modelo de lenguaje, el sistema resuelve quién
está hablando:

- Si el identificador de chat corresponde al número de la dueña, el mensaje
  va al **cerebro del admin**.
- Si el identificador está registrado en la tabla de meseros, va al **cerebro
  del mesero**.
- Cualquier otro número recibe un rechazo estático de inmediato: "Este número
  no está dado de alta. Pídele al admin que te registre." Ningún modelo de
  lenguaje se invoca.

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

El clasificador reconoce cuatro intenciones:

- **Ordenar** — el mesero está añadiendo ítems a una orden (nueva o existente).
- **Quitar** — el mesero quiere eliminar algo de una orden abierta.
- **Cuenta** — el mesero pide el desglose y cierre de una orden.
- **Otro** — cualquier mensaje que no encaje. La cajita de acción responde con
  una plantilla pidiendo aclaración, sin llamar a un extractor.

"Otro" es la válvula de escape: el sistema nunca inventa una intención.

---

## Intenciones del admin

El clasificador del admin reconoce cuatro intenciones:

- **Alta de mesero** — registrar un número de teléfono para que pueda operar.
- **Baja de mesero** — quitar un número registrado.
- **Alta de producto** — agregar un producto al catálogo.
- **Otro** — válvula de escape, misma lógica que en el mesero.

---

## Estado sin memoria entre turnos

El grafo no tiene checkpointer: cada mensaje arranca desde cero. Todo lo que
el mesero "recuerda" entre un mensaje y el siguiente está externalizado en
Redis:

- La **orden activa**: qué orden está en mano para no tener que repetir la
  clave en cada mensaje.
- Los **ítems pendientes de clave**: los ítems que el mesero mandó sin decir
  todavía a qué mesa van.

Esto mantiene el grafo simple y reproducible: con el mensaje entrante y el
contenido de Redis en ese instante, cualquier turno puede replay arse. Las
instantáneas de turno en RethinkDB guardan exactamente esa información para
depuración (ver [base_de_datos.md](base_de_datos.md)).

---

## Flujo de aclaración: orden sin clave

Cuando el mesero manda ítems pero no dice a qué mesa corresponden y no hay
orden activa, el extractor devuelve los ítems sin clave. La cajita de acción
los guarda en Redis como pendientes y responde: "¿Para qué mesa u orden es?"

El siguiente mensaje del mesero puede traer solo la clave. La cajita de acción
detecta que hay ítems pendientes y crea la orden en ese momento. Así el mesero
no pierde lo que ya dictó y el sistema no inventa claves.

---

## Referencias

- Ciclo de vida de órdenes, catálogo y tablas: [base_de_datos.md](base_de_datos.md)
- Features del mesero: [features/mesero.md](features/mesero.md)
- Features del admin: [features/admin.md](features/admin.md)
