# Features: Cocinero

## Descripción general

El cocinero trabaja con un tablero abierto en una tablet. Cada orden que
entra aparece como una card tipo post-it con la mesa y lo que pidió, en el
orden en que va llegando — el mismo tendedero de papelitos, pero en pantalla.
Cuando despacha una orden, pulsa una equis grandota en la card y esta
desaparece; si la cerró por error, puede deshacerlo. El tablero solo muestra:
es una página web, sin app que instalar, y el mandil resuelve lo de los dedos
grasosos.

## Ver órdenes en el tablero del cocinero

```gherkin
Feature: Ver órdenes en el tablero del cocinero

  Scenario: Entra una orden nueva
    Given el tablero ya está abierto
    When llega la orden
    Then la card aparece con la mesa y lo que pidió
```

## Las órdenes aparecen en orden de llegada

```gherkin
Feature: Las órdenes aparecen en orden de llegada

  Scenario: Entra una orden con otras ya en el tablero
    Given hay órdenes abiertas en el tablero
    When llega una orden nueva
    Then su card aparece al final de la fila
         (como el papelito recién colgado en el tendedero)
```

## El cocinero despacha una orden

```gherkin
Feature: El cocinero despacha una orden

  Scenario: El cocinero cierra una orden ya despachada
    Given la card sigue ahí abierta
    When el cocinero pulsa la equis grandota
    Then la card desaparece y ya no estorba
```

## Deshacer un cierre accidental

```gherkin
Feature: Deshacer un cierre accidental

  Scenario: El cocinero pulsa la equis sin querer
    Given el cocinero acaba de cerrar una card
    When pide deshacer el cierre
    Then la card regresa al tablero en su lugar
```

## Ítem agregado a una orden ya despachada

```gherkin
Feature: Ítem agregado a una orden ya despachada

  Scenario: La mesa pide algo más cuando su card ya se cerró
    Given la mesa uno ya recibió su orden (card cerrada) y no ha pagado
    When llega el mensaje del burrito
    Then aparece una card nueva solo con el burrito
         (y el burrito se suma a la cuenta de la mesa uno)
```

## El tablero no pierde órdenes

```gherkin
Feature: El tablero no pierde órdenes

  Scenario: La tablet se recarga
    Given hay órdenes abiertas en el tablero
    When la página se recarga o pierde y recupera la conexión
    Then las órdenes abiertas siguen ahí
```
