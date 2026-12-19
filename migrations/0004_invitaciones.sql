-- Alta de meseros con código de invitación, sin teléfonos.
-- La dueña da de alta un mesero por nombre y el bot le da un código de un solo uso
-- (vence en 72 horas). El mesero se lo escribe al bot y su cuenta de Telegram queda
-- ligada a ese mesero. La dueña entra igual, con el secreto ADMIN_CODE.
-- Todavía no hay datos de verdad, así que las tablas de teléfonos se tiran.

DROP TABLE telegram_users;
DROP TABLE waiters;

CREATE TABLE waiters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- "Juan": con él se le da de baja
  telegram_id INTEGER UNIQUE,                -- null hasta que use su código
  invite_code TEXT UNIQUE,                   -- 8 dígitos; null cuando ya se usó
  invite_expires_at INTEGER,
  created_at INTEGER NOT NULL
);

-- La cuenta de Telegram de la dueña. Una sola: si entra desde otro teléfono, reemplaza a la anterior.
CREATE TABLE admins (
  telegram_id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL
);

-- Cuentas de Telegram sin alta a las que ya se les pidió el código, para no contestarles otra vez.
CREATE TABLE telegram_strangers (
  telegram_id INTEGER PRIMARY KEY,
  asked_at INTEGER NOT NULL
);

ALTER TABLE orders RENAME COLUMN waiter_phone TO waiter_id;
ALTER TABLE waiter_context RENAME COLUMN phone TO waiter_id;
