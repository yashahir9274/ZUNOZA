export interface Invite {
  code: string;
  daily_limit: number;
}

export async function findInvite(db: D1Database, code: string | null): Promise<Invite | null> {
  if (!code || code.length > 64) return null;
  return db.prepare("SELECT code, daily_limit FROM invites WHERE code = ? AND active = 1").bind(code).first<Invite>();
}

export async function photosToday(db: D1Database, day: string, code: string): Promise<number> {
  const photos = await db.prepare("SELECT photos FROM usage WHERE day = ? AND code = ?").bind(day, code).first<number>("photos");
  return photos ?? 0;
}

/** Counts one photo against the person's daily limit. Returns false when they have none left. */
export async function reservePhoto(db: D1Database, day: string, invite: Invite): Promise<boolean> {
  if (invite.daily_limit < 1) return false;
  const row = await db
    .prepare(
      `INSERT INTO usage (day, code, photos) VALUES (?1, ?2, 1)
       ON CONFLICT (day, code) DO UPDATE SET photos = photos + 1 WHERE photos < ?3
       RETURNING photos`,
    )
    .bind(day, invite.code, invite.daily_limit)
    .first();
  return row !== null;
}

export async function releasePhoto(db: D1Database, day: string, code: string): Promise<void> {
  await db.prepare("UPDATE usage SET photos = photos - 1 WHERE day = ? AND code = ? AND photos > 0").bind(day, code).run();
}

/** Sets neurons aside from the app's shared daily budget. Returns false when they would not fit. */
export async function reserveNeurons(db: D1Database, day: string, neurons: number, budget: number): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO spend (day, neurons) VALUES (?1, ?2)
       ON CONFLICT (day) DO UPDATE SET neurons = neurons + ?2 WHERE neurons + ?2 <= ?3
       RETURNING neurons`,
    )
    .bind(day, neurons, budget)
    .first();
  return row !== null;
}
