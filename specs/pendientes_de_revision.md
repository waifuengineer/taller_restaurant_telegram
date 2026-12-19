# Pendientes de la revisión antes del merge

Una revisión completa de la rama encontró errores; los que eran bugs claros ya
están corregidos y tienen su prueba en `test/review.test.ts`. Esto es lo que
queda: cosas de diseño que hay que decidir, o riesgos que solo se pueden medir
desplegado.

## Corregido

- La tablet perdía la sesión a medianoche aunque el local siguiera abierto: el
  código y la cookie ahora duran la jornada (`BUSINESS_DAY_START_HOUR`). Si la X
  contesta 401, la página vuelve a pedir el código.
- Los platillos que esperaban su mesa se iban a la mesa equivocada, y un segundo
  mensaje sin mesa borraba el primero.
- Si avisarle a la tablet fallaba después de guardar, el mesero recibía "algo
  falló" y podía duplicar la orden.
- Con más de 100 comandas pendientes el tablero dejaba de cargar.
- El tope de 5 intentos del código se saltaba mandando muchos a la vez.
- No había tope de cantidad: "mil de asada" se capturaba. Ahora más de 30 de un
  platillo se pregunta.
- Se podían colar platillos a una orden que otra petición acababa de cobrar.
- Latido en el WebSocket: si el wifi se cae a medias, la tablet lo nota en 45 s,
  enseña "Sin conexión" y se reconecta.
- Detalles: `/codigo@MiBot`, detalle de error recortado, hora de jornada mal
  escrita, `CODE_SECRET` vacío, número sin alta con llave faltante, día de la
  semana para que el modelo calcule "el viernes".

## Para decidir

- **La dueña no puede tomar órdenes.** Su número solo va al cerebro del admin.
  Si también mesea, necesita otro número, o hay que dejar que el admin también
  ordene.
- **No se puede cancelar una orden.** Solo se cierra con "ya pagó", así que una
  orden equivocada entra al corte. Una orden vaciada con "quita" y luego
  "pagada" cuenta como una orden de $0.
- **Cobrar no quita las cards.** Las comandas de una mesa que ya pagó siguen en
  el tablero hasta que el cocinero las tache (a propósito: a veces se cobra
  antes de servir).
- **Quitar algo ya despachado** no le avisa a la cocina, y si se deshace el
  despacho de una comanda que se quedó vacía, vuelve como card vacía.
- **El tope de intentos es por IP.** Quien rote IPs puede intentar más. Se
  podría poner además un tope global por minuto. Los fallos tampoco "se
  olvidan" si no llegan a 5.
- **Las tablas `turns` y `login_attempts` crecen para siempre.** Caben de
  sobra en 5 GB, pero se podría borrar lo viejo de vez en cuando.

## Riesgos que hay que medir desplegado

- **Telegram y los tiempos.** La respuesta viaja en la respuesta del webhook.
  Si voz + dos llamadas al modelo tardan más de lo que Telegram espera, el
  mesero no recibe respuesta aunque la orden sí se guardó, y el reintento se
  descarta por duplicado. Si pasa, la salida es contestar con `sendMessage`
  (el token del bot ya está configurado).
- **CPU en arranque en frío.** El primer mensaje de un Worker recién levantado
  midió ~27 ms de CPU contra 10 ms del plan Free, y ahora carga tres SDKs de
  proveedores. Si Cloudflare lo corta, se pierde ese mensaje. Se puede cargar
  solo el SDK del modelo elegido con `import()` dinámico.
- **Proveedores sin probar con llaves reales.** Las peticiones están probadas
  contra un servidor falso. Falta una prueba real con cada modelo, sobre todo
  la respuesta de Gemini para voz.
- **Fecha del corte calculada por el modelo.** "el viernes" lo calcula el
  modelo con la fecha y el día de hoy. Si se equivoca, el corte es de otro
  día; el corte siempre dice de qué fecha es, así que se nota.
- **Tablero recién conectado.** Hay una ventana muy corta en la que una card
  nueva puede quedar tapada por el tablero completo que se manda al conectar;
  aparece en la siguiente reconexión (el latido la fuerza a los 45 s si hay
  problemas, pero no si la conexión está sana).
