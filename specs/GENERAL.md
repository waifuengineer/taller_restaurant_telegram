# Sistema de comandas para un puesto de tacos

## Descripción general

Sistema para digitalizar un puesto de tacos: el mesero captura órdenes por
Telegram, el cocinero las despacha desde una tablet, y al cierre el negocio
ve sus números.

El dolor que justifica el sistema no es el menú digital ni la tablet: es el
corte de caja. Hoy la dueña junta los papelitos del día y suma a mano —
compara insumos contra venta, saca márgenes y decide cuánta carne pedir
mañana. Eso es inteligencia de negocios hecha de cabeza a las dos de la
mañana. Con las órdenes digitalizadas, ese cierre se vuelve un botón.

## Actores

- **Mesero** — dicta o escribe la orden por Telegram.
- **Cocinero** — despacha las órdenes desde la tablet.
- **Dueña** — consulta el corte de caja al final del día.

## Restricciones

- Costo cero para el local: la captura vive en Telegram, que es gratis y
  amigable con bots.
- Sin app que publicar: el tablero del cocinero es una página web; nada pasa
  por Play Store ni App Store.
- Sin menú que aprender: el mesero escribe o dicta la orden en lenguaje
  natural, igualito que se la diría al taquero, y una IA la interpreta.

## Features

Del lado del mesero ([features/mesero.md](features/mesero.md)):

- Tomar orden por Telegram
- Dictar la orden por voz
- Orden con modificadores
- Agregar un ítem a una orden ya tomada
- Quitar un ítem de una orden abierta
- Cerrar la cuenta de una mesa
- Cuenta de una mesa sin pedidos
- Registrar el pago de una mesa
- Reabrir una mesa después de pagada
- Mensaje que no se entiende

Del lado del admin ([features/admin.md](features/admin.md)):

- Dar de alta / baja meseros
- Alta de productos con precio
- Cambiar el precio de un producto
- Corte de caja

Del lado del cocinero ([features/cocinero.md](features/cocinero.md)):

- Ver órdenes en el tablero del cocinero
- Las órdenes aparecen en orden de llegada
- El cocinero despacha una orden
- Deshacer un cierre accidental
- Ítem agregado a una orden ya despachada
- El tablero no pierde órdenes

## Fuera de alcance (por ahora)

- **Reportes de la dueña más allá del corte** ([features/admin.md](features/admin.md)):
  gráficas de venta por día, márgenes y la sugerencia de cuánta carne
  comprar. Se diseñan cuando haya semanas de datos reales.
- **Arquitectura**: harina de otro costal; este documento describe qué hace
  el sistema, no cómo se construye. El cómo está en
  [ARQUITECTURA.md](ARQUITECTURA.md).

## Principios de este documento

- Menos es más.
- Descriptivo, no prescriptivo.
