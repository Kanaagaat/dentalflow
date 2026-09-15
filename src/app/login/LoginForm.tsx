"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import styles from "./login.module.css";

/**
 * Ошибка входа бывает двух видов, и у них разное место на экране: про логин с
 * паролем — под полем пароля и красной рамкой на обоих полях (макет 1), про
 * связь и лимит попыток — полосой над формой: они не относятся к конкретному
 * полю, и подсвечивать поля было бы враньём.
 */
type LoginError = { kind: "credentials" | "general"; text: string };

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<LoginError | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError({
          kind: response.status === 401 ? "credentials" : "general",
          text: body.error ?? "Не удалось войти. Повторите попытку.",
        });
        setPending(false);
        return;
      }

      // refresh() обязателен: без него серверные компоненты админки останутся
      // отрисованными для неавторизованного посетителя из кеша роутера.
      router.replace(next);
      router.refresh();
    } catch {
      setError({ kind: "general", text: "Нет связи с сервером. Проверьте соединение." });
      setPending(false);
    }
  }

  const wrongCredentials = error?.kind === "credentials";

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      {error && error.kind === "general" ? (
        <p className={styles.banner} role="alert">
          <TriangleAlert className={styles.bannerIcon} size={16} aria-hidden="true" />
          {error.text}
        </p>
      ) : null}

      <div className={styles.field}>
        <label className={styles.label} htmlFor="login-email">
          Логин
        </label>
        <input
          id="login-email"
          className={wrongCredentials ? styles.inputInvalid : styles.input}
          // Не type="email": логином может быть короткое имя, и встроенная
          // проверка браузера не дала бы отправить форму.
          type="text"
          name="email"
          autoComplete="username"
          required
          aria-invalid={wrongCredentials || undefined}
          aria-errormessage={wrongCredentials ? "login-error" : undefined}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.label} htmlFor="login-password">
          Пароль
        </label>
        <input
          id="login-password"
          className={wrongCredentials ? styles.inputInvalid : styles.input}
          type="password"
          name="password"
          autoComplete="current-password"
          required
          aria-invalid={wrongCredentials || undefined}
          aria-errormessage={wrongCredentials ? "login-error" : undefined}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        {wrongCredentials ? (
          <p className={styles.fieldError} id="login-error" role="alert">
            <TriangleAlert className={styles.fieldErrorIcon} size={16} aria-hidden="true" />
            {error.text} Проверьте раскладку — пароль чувствителен к регистру.
          </p>
        ) : null}
      </div>

      <button className={styles.submit} type="submit" disabled={pending}>
        {pending ? "Проверяем…" : "Войти"}
      </button>
    </form>
  );
}
