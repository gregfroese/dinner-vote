import { DatabaseSync } from 'node:sqlite';

export type DB = DatabaseSync;

const SCHEMA = `
pragma foreign_keys = on;

create table if not exists people (
  id integer primary key,
  name text not null,
  avatar text not null default '🙂',
  is_parent integer not null default 0,
  -- printed on the person's QR card; rotating it invalidates the card (and their sessions)
  card_token text not null unique,
  created_at text not null default (datetime('now'))
);

create table if not exists sessions (
  token_hash text primary key,
  person_id integer not null references people(id) on delete cascade,
  created_at text not null default (datetime('now'))
);

create table if not exists meals (
  id integer primary key,
  name text not null,
  emoji text not null default '🍽️',
  notes text not null default '',
  archived integer not null default 0,
  pinned_by integer references people(id) on delete set null,  -- pinned for the next ballot
  created_at text not null default (datetime('now'))
);

create table if not exists weeks (
  id integer primary key,
  start_date text not null unique,                      -- the Monday
  status text not null check (status in ('voting', 'closed', 'locked')),
  closes_at text not null,                              -- ISO timestamp
  created_at text not null default (datetime('now'))
);

create table if not exists ballot_items (
  week_id integer not null references weeks(id) on delete cascade,
  meal_id integer not null references meals(id),
  reason text not null,
  picked_by integer references people(id) on delete set null,
  position integer not null,
  primary key (week_id, meal_id)
);

create table if not exists votes (
  week_id integer not null,
  person_id integer not null references people(id) on delete cascade,
  meal_id integer not null,
  rating integer not null check (rating between 0 and 3),
  updated_at text not null default (datetime('now')),
  primary key (week_id, person_id, meal_id),
  foreign key (week_id, meal_id) references ballot_items(week_id, meal_id) on delete cascade
);

create table if not exists plan_items (
  week_id integer not null references weeks(id) on delete cascade,
  day integer not null check (day between 0 and 6),     -- 0 = Monday
  meal_id integer not null references meals(id),
  status text check (status in ('eaten', 'skipped')),
  primary key (week_id, day)
);

-- What was eaten when. Plan items marked eaten write here; parents can also log past dinners.
create table if not exists history (
  id integer primary key,
  meal_id integer not null references meals(id) on delete cascade,
  eaten_on text not null,
  week_id integer references weeks(id) on delete cascade,
  day integer,
  unique (week_id, day)
);
create index if not exists history_meal on history(meal_id, eaten_on);

create table if not exists settings (key text primary key, value text not null);
`;

export function openDb(file: string): DB {
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('pragma journal_mode = wal;');
  db.exec(SCHEMA);
  return db;
}

/** Runs fn in a transaction (joins the outer one if already inside one). */
export function tx<T>(db: DB, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec('begin');
  try {
    const r = fn();
    db.exec('commit');
    return r;
  } catch (e) {
    db.exec('rollback');
    throw e;
  }
}
