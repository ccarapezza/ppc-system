// Esquema de la base del portal. Cada cambio es una entrada más en la lista;
// las que ya están aplicadas no se tocan. El portal las aplica al arrancar.
import type { Db } from '../db.ts';

interface Migration {
  id: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'grupos',
    sql: `
CREATE TABLE groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- El nombre se puso solo y todavía no lleva el de la persona
  auto_named boolean NOT NULL DEFAULT false,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Vínculos en OpenRemote. Cada cambio que los afecta sube links_version;
  -- links_synced es la última versión que quedó aplicada allá
  links_version bigint NOT NULL DEFAULT 1,
  links_synced bigint NOT NULL DEFAULT 0,
  links_checked_at timestamptz
);

CREATE TABLE group_members (
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  -- Id de la cuenta en Keycloak
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  since timestamptz NOT NULL DEFAULT now(),
  invited_by text,
  -- Copia del nombre y el email de la cuenta: se actualiza cuando la persona entra
  name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX group_members_user ON group_members (user_id);

CREATE TABLE group_boards (
  -- Id del asset en OpenRemote: una placa está en un solo grupo
  asset_id text PRIMARY KEY,
  group_id uuid NOT NULL REFERENCES groups(id) ON DELETE RESTRICT,
  added_by text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX group_boards_group ON group_boards (group_id);

-- Vínculos que hay que borrar en OpenRemote: esa cuenta dejó de tener acceso a
-- esa placa (la quitaron del grupo, o la placa se mudó a otro). Quedan
-- anotados hasta que el borrado se hizo, así no se pierden si OpenRemote no
-- respondía en ese momento.
CREATE TABLE revoked_links (
  asset_id text NOT NULL,
  user_id text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (asset_id, user_id)
);

CREATE TABLE meta (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

-- Un grupo tiene siempre al menos un dueño. Lo cuida el servidor; esto es la
-- red de abajo. Se revisa al cerrar la transacción, así al eliminar un grupo
-- (que se lleva a sus personas) no molesta.
CREATE FUNCTION group_keeps_an_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM groups WHERE id = OLD.group_id)
     AND NOT EXISTS (SELECT 1 FROM group_members WHERE group_id = OLD.group_id AND role = 'owner') THEN
    RAISE EXCEPTION 'el grupo % se queda sin dueño', OLD.group_id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER group_keeps_an_owner
  AFTER UPDATE OF role OR DELETE ON group_members
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION group_keeps_an_owner();
`,
  },
];

// Número cualquiera, fijo: el candado que impide que dos procesos apliquen el
// esquema a la vez
const MIGRATION_LOCK = 770_412_001;

// Aplica lo que falte y devuelve los nombres de lo que aplicó
export async function migrate(db: Db, migrations: Migration[] = MIGRATIONS): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await tx.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await tx.query<{ id: number }>('SELECT id FROM schema_migrations')).rows.map((row) => row.id));
    const applied: string[] = [];
    for (const migration of [...migrations].sort((a, b) => a.id - b.id)) {
      if (done.has(migration.id)) continue;
      await tx.query(migration.sql);
      await tx.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [migration.id, migration.name]);
      applied.push(migration.name);
    }
    return applied;
  });
}
