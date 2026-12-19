# Features: Admin (Dueña)

## Descripción general

La dueña administra quién puede tomar órdenes y qué productos existen en el
catálogo, todo por el mismo canal de chat. No hay panel web ni formularios:
escribe el comando en lenguaje natural y el bot lo ejecuta.

## Dar de alta un mesero

```gherkin
Feature: Dar de alta un mesero

  Scenario: La dueña registra un número nuevo
    Given el número "+52 1 555-000-0001" no está registrado
    When la dueña escribe "agrega al mesero +52 1 555-000-0001"
    Then el bot confirma el alta
         y a partir de ese momento ese número puede tomar órdenes
```

## Dar de baja un mesero

```gherkin
Feature: Dar de baja un mesero

  Scenario: La dueña quita a un mesero registrado
    Given el número "+521555000001" está registrado como mesero
    When la dueña escribe "quita al mesero +521555000001"
    Then el bot confirma la baja
         y ese número ya no puede tomar órdenes
```

## Número no registrado intenta ordenar

```gherkin
Feature: Número no registrado intenta ordenar

  Scenario: Llega un mensaje de un número desconocido
    Given el número "+521999000000" no está registrado como mesero ni es el de la dueña
    When ese número manda cualquier mensaje al bot
    Then el bot responde "Este número no está dado de alta. Pídele al admin que te registre."
         y no pasa a ningún cerebro de IA
```

## Dar de alta un producto

```gherkin
Feature: Dar de alta un producto

  Scenario: La dueña agrega un producto con su precio
    Given el producto "taco de asada" no existe en el catálogo
    When la dueña escribe "agrega el taco de asada a 18"
    Then el bot confirma el alta con el precio ($18)
         y los meseros ya pueden ordenar ese producto

  Scenario: La dueña agrega un producto con descripción
    Given el producto "agua fresca" no existe en el catálogo
    When la dueña escribe "agrega el producto agua fresca a 22.50, descripción: sabor del día"
    Then el bot confirma el alta con el nombre y el precio

  Scenario: La dueña agrega un producto sin decir el precio
    Given el producto "gringa" no existe en el catálogo
    When la dueña escribe "agrega el producto gringa"
    Then el bot confirma el alta, avisa que quedó sin precio
         y le dice cómo ponérselo ("gringa a 25")
```

## Cambiar el precio de un producto

```gherkin
Feature: Cambiar el precio de un producto

  Scenario: La dueña sube un precio
    Given el "taco de pastor" cuesta $17
    When la dueña escribe "el pastor ahora a 20"
    Then el bot confirma "ahora cuesta $20 (antes $17)"

  Scenario: Lo que ya se pidió conserva su precio
    Given la mesa uno pidió un pastor cuando costaba $17
    When la dueña sube el pastor a $20
    And la mesa uno pide otro pastor
    Then la cuenta de la mesa uno trae un pastor a $17 y otro a $20

  Scenario: Precio de un producto que no existe
    Given "pizza" no está en el catálogo
    When la dueña escribe "la pizza a 90"
    Then el bot avisa que no encontró ese producto
         y no crea nada
```

## Dar de alta un producto que ya existe

```gherkin
Feature: Dar de alta un producto que ya existe

  Scenario: La dueña intenta registrar un producto duplicado
    Given el producto "taco de asada" ya existe en el catálogo
    When la dueña escribe "agrega el producto taco de asada"
    Then el bot avisa que ese producto ya está registrado
         y no crea un duplicado
```

---

## Notas

- La dueña consulta el corte de caja al final del día. Ese corte es el dolor
  que justifica todo el sistema (ver [GENERAL.md](../GENERAL.md)).
- La idea vendida: al cierre, con un botón, una IA le dice cuánto vendió de
  cada cosa, grafica la venta por día, saca los márgenes solos y sugiere
  cuánta carne comprar mañana según las últimas semanas.
- Los **reportes** se especifican hasta que las features de mesero y cocinero
  estén resueltas: no se diseñan reportes sobre data que todavía no existe.

- **Precios**: se guardan en pesos con centavos. Un producto sin precio se
  puede ordenar igual (no se frena el servicio por eso), pero la cuenta lo
  marca "sin precio" y avisa que no está sumado, para que la dueña se lo
  ponga.
