-- Esquema inicial de la taquería (SQLite / D1).
-- Las fechas son milisegundos desde 1970 (Date.now()).

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,          -- en minúsculas
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE waiters (
  phone TEXT PRIMARY KEY,             -- normalizado: +52 y dígitos
  created_at INTEGER NOT NULL
);

-- Telegram no da el teléfono: el usuario comparte su contacto una vez.
CREATE TABLE telegram_users (
  telegram_id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,                -- "mesa 1", "juan"…
  waiter_phone TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);
-- A lo sumo una orden abierta por clave.
CREATE UNIQUE INDEX orders_open_label ON orders (label) WHERE status = 'open';

-- Comandas: los papelitos que van a la cocina. Una orden puede tener varias.
CREATE TABLE tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders (id),
  label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'dispatched')),
  created_at INTEGER NOT NULL,
  dispatched_at INTEGER
);
CREATE INDEX tickets_status ON tickets (status, id);
CREATE INDEX tickets_order ON tickets (order_id);

-- Cada unidad es una fila: dos tacos = dos filas.
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT NOT NULL REFERENCES orders (id),
  ticket_id INTEGER NOT NULL REFERENCES tickets (id),
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,         -- nombre al momento de capturar
  details TEXT,                       -- "sin cebolla"
  created_at INTEGER NOT NULL
);
CREATE INDEX order_items_order ON order_items (order_id);
CREATE INDEX order_items_ticket ON order_items (ticket_id);

-- Lo que antes vivía en Redis: contexto del mesero que dura minutos.
CREATE TABLE waiter_context (
  phone TEXT PRIMARY KEY,
  active_order_id TEXT,
  pending_items TEXT,                 -- JSON, ítems que esperan su mesa
  expires_at INTEGER NOT NULL
);

-- Instantáneas de cada turno del cerebro, para depurar.
CREATE TABLE turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  message TEXT NOT NULL,
  role TEXT NOT NULL,
  initial_state TEXT NOT NULL,
  final_state TEXT NOT NULL,
  reply TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Updates de Telegram ya procesados (por si Telegram reintenta).
CREATE TABLE telegram_updates (
  update_id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE INDEX telegram_updates_created ON telegram_updates (created_at);

-- Intentos fallidos del código del día, por IP.
CREATE TABLE login_attempts (
  ip TEXT PRIMARY KEY,
  failures INTEGER NOT NULL,
  blocked_until INTEGER
);
