-- El nombre del mesero se compara sin mayúsculas ni acentos: "Ángel", "ángel" y "Angel"
-- son el mismo. COLLATE NOCASE de SQLite solo ignora mayúsculas en letras sin acento.
ALTER TABLE waiters ADD COLUMN name_key TEXT;
UPDATE waiters SET name_key = lower(name);
CREATE UNIQUE INDEX waiters_name_key ON waiters (name_key);
