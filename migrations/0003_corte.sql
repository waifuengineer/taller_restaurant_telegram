-- El corte de caja busca las órdenes cobradas en una jornada.
CREATE INDEX orders_closed_at ON orders (status, closed_at);
