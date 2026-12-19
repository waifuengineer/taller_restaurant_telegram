# Features: Mesero

## Descripción general

El mesero toma las órdenes desde un chat de Telegram. No hay menú que
aprenderse ni app que instalar: escribe o dicta la orden en lenguaje natural,
igualito que se la diría al taquero ("dos de asada con todo y un pastor sin
cebolla"), y una IA interpreta el mensaje y mete la orden a la cola del
cocinero. Por el mismo chat corrige la orden si la mesa cambia de opinión,
pide la cuenta con el desglose y el total, y avisa cuando la mesa ya pagó.

## Tomar orden por Telegram

```gherkin
Feature: Tomar orden por Telegram

  Scenario: El mesero captura la orden de una mesa
    Given el mesero tiene Telegram abierto
    When escribe "mesa uno, tres tacos de asada, dos tortas, tres refrescos"
    Then la orden aparece en el tablero del cocinero
```

## Dictar la orden por voz

```gherkin
Feature: Dictar la orden por voz

  Scenario: El mesero manda la orden en un audio
    Given el mesero tiene Telegram abierto
    When manda un audio diciendo "mesa dos, dos de pastor y un refresco"
    Then la orden aparece en el tablero del cocinero
         (igual que si la hubiera escrito)
         y el bot le repite lo que entendió del audio

  Scenario: El audio no se entiende
    Given el mesero tiene Telegram abierto
    When manda un audio que no se pudo transcribir o salió vacío
    Then el bot le pide que lo repita o lo escriba
         y no captura nada

  Scenario: El audio es muy largo
    Given el mesero tiene Telegram abierto
    When manda un audio de más de 90 segundos
    Then el bot le pide que lo mande en partes más cortas
```

## Orden con modificadores

```gherkin
Feature: Orden con modificadores

  Scenario: Los ítems llevan notas
    Given el mesero tiene Telegram abierto
    When escribe "mesa tres, dos de asada con todo y un pastor sin cebolla"
    Then la card del cocinero muestra cada ítem con su nota
         ("con todo", "sin cebolla")
```

## Agregar un ítem a una orden ya tomada

```gherkin
Feature: Agregar un ítem a una orden ya tomada

  Scenario: La mesa pide algo extra después de ordenar
    Given ya hay una orden abierta para la mesa uno
    When llega el mensaje del burrito
    Then el burrito se suma a la misma orden, no se abre una nueva
```

## Quitar un ítem de una orden abierta

```gherkin
Feature: Quitar un ítem de una orden abierta

  Scenario: La mesa se arrepiente de algo que pidió
    Given la orden abierta de la mesa uno incluye tres refrescos
    When el mesero escribe "quita un refresco de la mesa uno"
    Then la orden queda con dos refrescos
         (y el refresco quitado no aparece en la cuenta)
```

## Cerrar la cuenta de una mesa

```gherkin
Feature: Cerrar la cuenta de una mesa

  Scenario: La mesa pide su cuenta
    Given la mesa uno ya tiene pedidos capturados
    When el mesero escribe "cuenta de la mesa uno"
    Then recibe el desglose completo del pedido con el total sumado
         (un renglón por platillo con su importe, y el total en pesos)
         y la mesa sigue abierta hasta que avise que ya pagó

  Scenario: La cuenta trae algo sin precio
    Given la mesa uno pidió una gringa, que todavía no tiene precio
    When el mesero escribe "cuenta de la mesa uno"
    Then la gringa aparece como "sin precio"
         y el bot avisa que no está sumada en el total
```

> Cada platillo se cobra al precio que tenía cuando se pidió, aunque la dueña
> lo cambie después.

> Configurable: con `BILL_CLOSES_ORDER = "true"` pedir la cuenta también
> cierra la orden y ya no hace falta avisar el pago. Por default está en
> `"false"`.

## Cuenta de una mesa sin pedidos

```gherkin
Feature: Cuenta de una mesa sin pedidos

  Scenario: Piden la cuenta de una mesa vacía
    Given la mesa cinco no tiene ninguna orden capturada
    When el mesero escribe "cuenta de la mesa cinco"
    Then el bot avisa que esa mesa no tiene nada capturado
         (no regresa un total en cero como si nada)
```

## Registrar el pago de una mesa

```gherkin
Feature: Registrar el pago de una mesa

  Scenario: La mesa paga y su cuenta se cierra
    Given el mesero ya recibió la cuenta de la mesa uno
    When escribe "ya pagó la mesa uno"
    Then la cuenta queda cerrada y la mesa lista para reciclarse
```

## Reabrir una mesa después de pagada

```gherkin
Feature: Reabrir una mesa después de pagada

  Scenario: Llegan comensales nuevos a una mesa ya cobrada
    Given la mesa uno ya pagó su orden
    When llegan nuevos comensales y ordenan
    Then se abre una orden nueva para la mesa uno
         (no se mezcla con la anterior)
```

## Mensaje que no se entiende

```gherkin
Feature: Mensaje que no se entiende

  Scenario: Llega un mensaje ambiguo
    Given el mesero tiene Telegram abierto
    When escribe algo que no se entiende como una orden
    Then el bot pide aclaración en vez de inventar una orden
```

## Ordenar algo que no está en el catálogo

```gherkin
Feature: Ordenar algo que no está en el catálogo

  Scenario: El mesero pide un producto inexistente
    Given hay un catálogo de productos dado de alta
    When el mesero pide algo que no existe en el catálogo
    Then el bot avisa que ese producto no existe y no captura nada
         (no inventa el producto)
```
