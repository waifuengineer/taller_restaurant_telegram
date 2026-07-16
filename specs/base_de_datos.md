# Base de datos

## Por qué dos almacenes

El sistema distingue dos tipos de información con naturalezas opuestas:

La **información durable** —el catálogo de productos, los meseros registrados,
las órdenes y su historial— tiene que sobrevivir reinicios y servir de insumo
para el corte de caja. Vive en RethinkDB, una base documental que el taller
levanta con docker-compose.

La **información conversacional** —qué orden tiene activa cada mesero en este
momento, o los ítems que mandó sin decir todavía a qué mesa corresponden—
dura minutos, no días. Si se pierde al reiniciar el proceso no pasa nada grave:
el mesero vuelve a mandar el mensaje y listo. Guardarla en la base durable
solo añadiría escrituras y basura. Por eso vive en Redis (también levantado
con docker-compose), con una expiración automática de pocos minutos.

---

## RethinkDB — información durable

### `products` — catálogo de productos

Cada entrada representa un producto que el local tiene disponible para ordenar.
Tiene un identificador generado automáticamente, un nombre (guardado en
minúsculas y único dentro del catálogo para evitar duplicados), una descripción
opcional, y la fecha de creación.

El catálogo es el contrato entre el mesero y el sistema: si un producto no
está aquí, no se puede ordenar. Los meseros no administran el catálogo; eso es
responsabilidad de la dueña (ver [features/admin.md](features/admin.md)).
El precio aún no forma parte del catálogo — está pendiente de especificar
(ver nota en admin.md).

### `waiters` — meseros registrados

Cada entrada es un número de teléfono normalizado que funciona como
identificador primario. Solo los números en esta tabla pueden tomar órdenes;
cualquier otro número recibe un rechazo inmediato sin llegar al cerebro de IA.

La normalización del número conserva el signo `+` inicial y solo los dígitos
("+52 1 555-000" se guarda como "+521555000"). Se registra también la fecha
de alta.

### `orders` — órdenes

Es el corazón del sistema. Cada orden tiene:

- **Identificador** generado automáticamente.
- **Clave (label)**: texto libre que el mesero elige ("mesa 1", "juan", "orden
  7"). Se normaliza a minúsculas con espacios colapsados. Las claves son
  **reutilizables**: una vez cerrada una orden, la misma clave puede usarse para
  una orden nueva.
- **Teléfono del mesero** que la abrió.
- **Estado**: abierta o cerrada. Una orden cerrada es definitiva — no se
  reabre.
- **Ítems**: lista donde cada entrada registra un producto con su identificador,
  su nombre al momento de captura y los modificadores que pidió el comensal
  ("sin cebolla", "con todo"). Cada unidad es una entrada independiente: si la
  mesa pide dos tacos de asada, hay dos entradas idénticas, no una con
  cantidad 2.
- **Fechas** de creación y de cierre.

Un índice secundario sobre la clave permite encontrar rápido la orden abierta
de una mesa.

#### Invariantes del ciclo de vida

- En todo momento hay **a lo sumo una orden abierta por clave**. No pueden
  existir dos órdenes abiertas con la misma clave al mismo tiempo.
- Una orden **nace con clave y al menos un ítem**. No se abre una orden vacía.
- El cierre ocurre cuando el mesero pide la cuenta y la orden tiene ítems.
  Cerrar es **irreversible**: el estado pasa de abierta a cerrada y no vuelve
  atrás. Sobre una orden vacía no se genera cuenta ni se cierra.
- Una vez cerrada, su clave queda libre. Si llegan comensales nuevos a la
  misma mesa y ordenan, se crea una orden nueva con esa clave — **las órdenes
  anteriores no se tocan**.
- Todo producto capturado en un ítem **debe existir en el catálogo**. Si el
  mesero pide algo que no está, el bot lo avisa y no captura nada.

### `turns` — instantáneas de turno

Cada mensaje que pasa por el cerebro de IA genera una instantánea que guarda:
el identificador del chat, el texto recibido, el rol que lo procesó, el estado
inicial y final del grafo, y la respuesta enviada.

Estas instantáneas no participan en la conversación: su propósito es poder
**reproducir y depurar** cualquier turno después del hecho, especialmente
durante el taller donde los grafos cambian frecuentemente.

---

## Redis — contexto conversacional efímero

### Orden activa por mesero

Mientras el mesero está tomando una orden, el sistema recuerda qué orden tiene
"en mano" para que los mensajes siguientes sin clave explícita se sumen
automáticamente a esa misma orden. Este puntero expira en pocos minutos de
inactividad.

Cada vez que el mesero toca una orden —sumando ítems, quitando algo, o
cambiando de mesa— el temporizador se reinicia. Cambiar de clave cambia
también el puntero.

### Ítems pendientes de clave

Si el mesero manda ítems pero no dice a qué mesa u orden corresponden, y
tampoco hay una orden activa, el sistema los guarda temporalmente y pregunta:
"¿Para qué mesa u orden es?" Cuando llega la clave en el siguiente mensaje,
se crea la orden con los ítems guardados.

Estos ítems pendientes tienen la misma expiración que el puntero de orden
activa: si el mesero nunca manda la clave, desaparecen solos.

---

## Referencias

- Flujo del mesero: [features/mesero.md](features/mesero.md)
- Administración de catálogo y meseros: [features/admin.md](features/admin.md)
- Topología del cerebro de IA: [topologia_ai.md](topologia_ai.md)
