# Features: Admin (Dueña)

## Descripción general

La dueña administra quién puede tomar órdenes y qué productos existen en el
catálogo, todo por el mismo canal de chat. No hay panel web ni formularios:
escribe el comando en lenguaje natural y el bot lo ejecuta.

## Dar de alta un mesero

```gherkin
Feature: Dar de alta un mesero con código de invitación

  Scenario: La dueña da de alta a un mesero por nombre
    Given no hay ningún mesero que se llame "Juan"
    When la dueña escribe "da de alta a Juan"
    Then el bot le da un código de 8 dígitos para pasárselo a Juan,
         que sirve una sola vez y vence en 72 horas

  Scenario: El mesero entra con su código
    Given la dueña le pasó a Juan su código
    When Juan le escribe al bot por primera vez
    Then el bot le pide el código
    When Juan escribe el código
    Then el bot le dice "Listo, Juan, ya te reconozco"
         y desde ahí puede tomar órdenes

  Scenario: Se le perdió el código o cambió de teléfono
    Given Juan está dado de alta
    When la dueña escribe "código nuevo para Juan"
    Then el bot le da otro código y el anterior ya no sirve
         y cuando Juan lo usa desde su teléfono nuevo, el viejo deja de ser Juan

  Scenario: Ya hay un mesero con ese nombre
    Given Juan ya está dado de alta
    When la dueña escribe "da de alta a Juan"
    Then el bot avisa que ya existe y le sugiere pedir un código nuevo
```

## Dar de baja un mesero

```gherkin
Feature: Dar de baja un mesero

  Scenario: La dueña quita a un mesero por nombre
    Given Juan está dado de alta
    When la dueña escribe "da de baja a Juan"
    Then el bot confirma la baja
         y el bot ya no le contesta a Juan
```

## Ver los meseros

```gherkin
Feature: Ver los meseros

  Scenario: La dueña pregunta quiénes son sus meseros
    When la dueña escribe "¿quiénes son mis meseros?"
    Then el bot los lista y marca quién todavía no entra con su código
         o tiene el código vencido
```

## Alguien sin alta le escribe al bot

```gherkin
Feature: Cuenta desconocida

  Scenario: Primera vez
    Given la cuenta de Telegram no es de la dueña ni de ningún mesero
    When manda cualquier mensaje al bot
    Then el bot le pide el código que le dio la dueña
         y no pasa a ningún cerebro de IA

  Scenario: Después de pedirle el código
    When manda algo que no es un código
    Then el bot no contesta

  Scenario: Códigos equivocados
    When manda 5 códigos equivocados
    Then el bot la bloquea 15 minutos, aunque luego mande el bueno
```

## La dueña se da a conocer

```gherkin
Feature: La dueña entra con su secreto

  Scenario: Primera vez o teléfono nuevo
    When la dueña le escribe al bot el secreto ADMIN_CODE
    Then el bot la reconoce como la dueña
         y si antes entró desde otro teléfono, ese deja de ser la dueña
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

## Corte de caja

```gherkin
Feature: Corte de caja

  Scenario: La dueña pide el corte al cierre
    Given hoy se cobraron varias mesas
    When la dueña escribe "corte de hoy"
    Then recibe cuánto se cobró en pesos y en cuántas órdenes
         y cuántos se vendieron de cada platillo, con su importe,
         del que más se vendió al que menos

  Scenario: El cierre es después de medianoche
    Given el local cierra a las dos de la mañana
    When la dueña escribe "corte de hoy" a las 2:00 AM
    Then el corte es de la jornada que acaba de terminar, no del día nuevo
         (la jornada empieza a las 6:00 AM y termina a las 5:59 AM)

  Scenario: Corte de otro día
    Given el 17 de diciembre se cobraron mesas
    When la dueña escribe "corte de ayer" o "corte del 17 de diciembre"
    Then recibe el corte de esa jornada

  Scenario: Quedan mesas sin cobrar
    Given la mesa cuatro sigue abierta
    When la dueña pide el corte de hoy
    Then el corte avisa cuántas órdenes siguen abiertas, cuáles son
         y cuánto llevan, aparte de lo cobrado

  Scenario: Se vendió algo sin precio
    Given se cobró una orden con una gringa sin precio
    When la dueña pide el corte de ese día
    Then el corte avisa cuántos platillos sin precio no se sumaron

  Scenario: Un día sin ventas
    Given no se cobró ninguna orden ese día
    When la dueña pide el corte
    Then el bot avisa que no se cobró nada (no regresa un total en cero como si nada)
```

---

## Notas

- La dueña consulta el corte de caja al final del día. Ese corte es el dolor
  que justifica todo el sistema (ver [GENERAL.md](../GENERAL.md)).
- Una venta cuenta el día en que se **cobró** (cuando el mesero avisó "ya
  pagó"), no el día en que se pidió.
- La hora en que empieza la jornada es un setting (`BUSINESS_DAY_START_HOUR`,
  por default 6) porque cada local cierra a una hora distinta.
- La idea vendida va más allá del corte: que una IA grafique la venta por día,
  saque los márgenes solos y sugiera cuánta carne comprar mañana según las
  últimas semanas. Eso queda para cuando haya semanas de datos reales.

- **Precios**: se guardan en pesos con centavos. Un producto sin precio se
  puede ordenar igual (no se frena el servicio por eso), pero la cuenta lo
  marca "sin precio" y avisa que no está sumado, para que la dueña se lo
  ponga.
