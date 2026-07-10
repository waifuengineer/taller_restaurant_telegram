# Features: Admin (Dueña)

> Pendiente de especificar.

## Notas

- La dueña consulta el corte de caja al final del día. Ese corte es el dolor
  que justifica todo el sistema (ver [GENERAL.md](../GENERAL.md)).
- La idea vendida: al cierre, con un botón, una IA le dice cuánto vendió de
  cada cosa, grafica la venta por día, saca los márgenes solos y sugiere
  cuánta carne comprar mañana según las últimas semanas.
- Se especifica hasta que las features de mesero y cocinero estén resueltas:
  no se diseñan reportes sobre data que todavía no existe.

## Dependencias

- **Catálogo de productos y precios**: para que la cuenta del mesero traiga
  "el total sumado", cada producto necesita un precio registrado en algún
  lado. Registrar y mantener ese catálogo es responsabilidad de la dueña —
  pendiente de especificar junto con el resto de admin.
