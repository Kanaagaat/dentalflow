import { redirect } from "next/navigation";
import { authStore } from "@/lib/auth/store";
import { safeRedirectPath } from "@/lib/auth/redirect";
import { currentUser } from "@/lib/auth/session";
import { LoginForm } from "./LoginForm";
import styles from "./login.module.css";

export const metadata = { title: "Вход — DentalFlow" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  if (await currentUser()) redirect("/dashboard");

  const { next } = await searchParams;
  // Открытый редирект: без проверки `?next=https://…` или `?next=/\evil.com`
  // уводит владельца на чужой сайт сразу после успешного входа.
  const target = safeRedirectPath(next);

  const noAccounts = (await authStore().countUsers()) === 0;

  return (
    <main className={styles.screen}>
      <div className={styles.panel}>
        <div className={styles.brand}>
          <h1 className={styles.brandName}>DentalFlow</h1>
          <p className={styles.brandLine}>
            Панель управления WhatsApp-агентом клиники.
          </p>
        </div>

        <div className={styles.card}>
          <LoginForm next={target} />
        </div>

        {noAccounts ? (
          <p className={styles.note}>
            Учётных записей ещё нет. Создайте первую командой{" "}
            <code>npm run admin:create</code> на сервере с доступом к базе.
          </p>
        ) : (
          <p className={styles.note}>
            Забыли пароль — напишите владельцу клиники: сброс делается командой{" "}
            <code>npm run admin:password</code> на сервере.
          </p>
        )}
      </div>
    </main>
  );
}
