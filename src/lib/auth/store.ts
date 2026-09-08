import { randomUUID } from "node:crypto";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import { hasDatabase, query, queryOne } from "@/lib/db/client";
import { hashPassword } from "@/lib/auth/password";

export type AdminRole = "owner" | "admin" | "viewer";

export interface AdminUser {
  id: string;
  clinicId: string;
  /**
   * Логин. Лежит в колонке `email`, но адресом почты быть не обязан —
   * короткое имя вроде `admin` тоже допустимо.
   */
  email: string;
  role: AdminRole;
  passwordHash: string;
}

export interface StoredSession {
  userId: string;
  expiresAt: Date;
}

export interface AuthStore {
  findUserByEmail(email: string): Promise<AdminUser | null>;
  findUserById(id: string): Promise<AdminUser | null>;
  /**
   * `clinicId` обязателен: администратор всегда принадлежит одной клинике, и
   * подстановка клиники по умолчанию заводила бы владельца второй клиники в
   * данные первой.
   */
  createUser(input: {
    clinicId: string;
    email: string;
    passwordHash: string;
    role?: AdminRole;
  }): Promise<AdminUser>;
  countUsers(): Promise<number>;
  setPassword(userId: string, passwordHash: string): Promise<void>;
  createSession(tokenHash: string, userId: string, expiresAt: Date): Promise<void>;
  findSession(tokenHash: string): Promise<StoredSession | null>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteSessionsForUser(userId: string): Promise<void>;
}

interface UserRow {
  id: string;
  clinic_id: string;
  email: string;
  role: AdminRole;
  password_hash: string;
}

function toUser(row: UserRow): AdminUser {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    email: row.email,
    role: row.role,
    passwordHash: row.password_hash,
  };
}

class PostgresAuthStore implements AuthStore {
  async findUserByEmail(email: string): Promise<AdminUser | null> {
    const row = await queryOne<UserRow>(
      `select id, clinic_id, email, role, password_hash
         from admin_users where lower(email) = lower($1)`,
      [email],
    );
    return row ? toUser(row) : null;
  }

  async findUserById(id: string): Promise<AdminUser | null> {
    const row = await queryOne<UserRow>(
      `select id, clinic_id, email, role, password_hash
         from admin_users where id = $1`,
      [id],
    );
    return row ? toUser(row) : null;
  }

  async createUser(input: {
    clinicId: string;
    email: string;
    passwordHash: string;
    role?: AdminRole;
  }): Promise<AdminUser> {
    const row = await queryOne<UserRow>(
      `insert into admin_users (id, clinic_id, email, password_hash, role)
       values ($1, $2, $3, $4, $5)
       returning id, clinic_id, email, role, password_hash`,
      [
        `user_${randomUUID()}`,
        input.clinicId,
        input.email.trim(),
        input.passwordHash,
        input.role ?? "owner",
      ],
    );
    if (!row) throw new Error("Не удалось создать пользователя.");
    return toUser(row);
  }

  async countUsers(): Promise<number> {
    const row = await queryOne<{ count: string }>(`select count(*) from admin_users`);
    return Number(row?.count ?? 0);
  }

  async setPassword(userId: string, passwordHash: string) {
    await query(`update admin_users set password_hash = $2 where id = $1`, [
      userId,
      passwordHash,
    ]);
  }

  async createSession(tokenHash: string, userId: string, expiresAt: Date) {
    // Заодно чистим протухшие строки: отдельный планировщик ради этого не нужен.
    await query(`delete from admin_sessions where expires_at < now()`);
    await query(
      `insert into admin_sessions (token_hash, user_id, expires_at) values ($1, $2, $3)`,
      [tokenHash, userId, expiresAt.toISOString()],
    );
    await query(`update admin_users set last_login_at = now() where id = $1`, [userId]);
  }

  async findSession(tokenHash: string): Promise<StoredSession | null> {
    const row = await queryOne<{ user_id: string; expires_at: Date }>(
      `select user_id, expires_at from admin_sessions
        where token_hash = $1 and expires_at > now()`,
      [tokenHash],
    );
    return row ? { userId: row.user_id, expiresAt: row.expires_at } : null;
  }

  async deleteSession(tokenHash: string) {
    await query(`delete from admin_sessions where token_hash = $1`, [tokenHash]);
  }

  async deleteSessionsForUser(userId: string) {
    await query(`delete from admin_sessions where user_id = $1`, [userId]);
  }
}

interface MemoryAuthState {
  users: Map<string, AdminUser>;
  sessions: Map<string, StoredSession>;
  seeded: boolean;
}

declare global {
  var dentalFlowAuth: MemoryAuthState | undefined;
}

/**
 * Хранилище для локальной разработки и тестов, когда `DATABASE_URL` не задан.
 * Учётная запись берётся из `ADMIN_EMAIL` и `ADMIN_PASSWORD`; без них вход
 * невозможен вообще — «пустого» пароля по умолчанию здесь намеренно нет.
 */
class MemoryAuthStore implements AuthStore {
  private state(): MemoryAuthState {
    globalThis.dentalFlowAuth ??= {
      users: new Map(),
      sessions: new Map(),
      seeded: false,
    };
    return globalThis.dentalFlowAuth;
  }

  private async seed() {
    const state = this.state();
    if (state.seeded) return;
    state.seeded = true;

    const email = process.env.ADMIN_EMAIL?.trim();
    const password = process.env.ADMIN_PASSWORD;
    if (!email || !password) return;

    const user: AdminUser = {
      id: "user_local",
      clinicId: PRIMARY_CLINIC_ID,
      email,
      role: "owner",
      passwordHash: await hashPassword(password),
    };
    state.users.set(user.id, user);
  }

  async findUserByEmail(email: string): Promise<AdminUser | null> {
    await this.seed();
    for (const user of this.state().users.values()) {
      if (user.email.toLowerCase() === email.trim().toLowerCase()) return user;
    }
    return null;
  }

  async findUserById(id: string): Promise<AdminUser | null> {
    await this.seed();
    return this.state().users.get(id) ?? null;
  }

  async createUser(input: {
    clinicId: string;
    email: string;
    passwordHash: string;
    role?: AdminRole;
  }): Promise<AdminUser> {
    await this.seed();
    const user: AdminUser = {
      id: `user_${randomUUID()}`,
      clinicId: input.clinicId,
      email: input.email.trim(),
      role: input.role ?? "owner",
      passwordHash: input.passwordHash,
    };
    this.state().users.set(user.id, user);
    return user;
  }

  async countUsers(): Promise<number> {
    await this.seed();
    return this.state().users.size;
  }

  async setPassword(userId: string, passwordHash: string) {
    const user = this.state().users.get(userId);
    if (user) user.passwordHash = passwordHash;
  }

  async createSession(tokenHash: string, userId: string, expiresAt: Date) {
    this.state().sessions.set(tokenHash, { userId, expiresAt });
  }

  async findSession(tokenHash: string): Promise<StoredSession | null> {
    const session = this.state().sessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt.getTime() <= Date.now()) {
      this.state().sessions.delete(tokenHash);
      return null;
    }
    return session;
  }

  async deleteSession(tokenHash: string) {
    this.state().sessions.delete(tokenHash);
  }

  async deleteSessionsForUser(userId: string) {
    for (const [hash, session] of this.state().sessions) {
      if (session.userId === userId) this.state().sessions.delete(hash);
    }
  }
}

export function authStore(): AuthStore {
  return hasDatabase() ? new PostgresAuthStore() : new MemoryAuthStore();
}
