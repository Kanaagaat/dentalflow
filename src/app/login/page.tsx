import { redirect } from "next/navigation";
import { authStore } from "@/lib/auth/store";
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
  // Открытый редирект: без проверки `?next=https://…` уводит владельца на чужой
  // сайт сразу после успешного входа.
  const target = next?.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";

  const noAccounts = (await authStore().countUsers()) === 0;

  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <h1 className={styles.brand}>DentalFlow</h1>
        <p className={styles.hint}>Панель управления WhatsApp-агентом клиники.</p>

        <LoginForm next={target} />

        {noAccounts ? (
          <p className={styles.setup}>
            Учётных записей ещё нет. Создайте первую командой{" "}
            <code>npm run admin:create</code> на сервере с доступом к базе.
          </p>
        ) : null}
      </div>
    </main>
  );
}
