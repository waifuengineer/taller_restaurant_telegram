-- Precios en centavos (entero) para no pelear con decimales.
-- Un producto puede no tener precio todavía (NULL): se puede pedir, pero la cuenta lo avisa.
ALTER TABLE products ADD COLUMN price_cents INTEGER;

-- El precio se copia a cada ítem al momento de pedirlo: si mañana sube el precio,
-- las cuentas viejas no cambian.
ALTER TABLE order_items ADD COLUMN unit_price_cents INTEGER;
