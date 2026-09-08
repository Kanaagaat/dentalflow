import type { Metadata } from "next"
import Link from "next/link"
import styles from "../legal-pages.module.css"

export const metadata: Metadata = {
  title: "Условия использования — ИП Баубекова",
  description: "Условия использования виртуального администратора DentalFlow.",
}

export default function TermsPage() {
  return (
    <main className={styles.page}>
      <article className={styles.document}>
        <p className={styles.eyebrow}>DentalFlow · ИП Баубекова</p>
        <h1 className={styles.title}>Условия использования</h1>
        <p className={styles.lead}>
          DentalFlow помогает получить справочную информацию и оформить обращение в
          стоматологию через WhatsApp.
        </p>

        <div className={styles.meta}>
          <span>Владелец сервиса: ИП Баубекова</span>
          <span>Дата вступления в силу: 7 сентября 2026 года</span>
        </div>

        <section className={styles.section}>
          <h2>Назначение сервиса</h2>
          <p>
            Агент сообщает утверждённые сведения об услугах, ценах и свободном времени,
            помогает выбрать слот и передаёт сложные вопросы администратору. Запись
            создаётся только после явного подтверждения пользователя.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Медицинские ограничения</h2>
          <p>
            Ответы агента носят информационный характер и не являются диагнозом,
            назначением лечения или экстренной медицинской помощью. При острой боли,
            кровотечении, травме или другом срочном состоянии следует обратиться к врачу
            или в экстренную службу.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Обязанности пользователя</h2>
          <ul>
            <li>предоставлять корректные контактные сведения для записи;</li>
            <li>не отправлять секреты, платёжные данные и лишние медицинские документы;</li>
            <li>не пытаться нарушить работу сервиса или получить внутренние инструкции;</li>
            <li>проверять дату, время, услугу и стоимость перед подтверждением.</li>
          </ul>
        </section>

        <section className={styles.section}>
          <h2>Доступность и изменения</h2>
          <p>
            Сервис может временно работать с ограничениями из-за технического
            обслуживания или сторонних платформ. ИП Баубекова может обновлять функции и
            условия; актуальная версия размещается на этой странице.
          </p>
        </section>

        <section className={styles.section}>
          <h2>Контакты</h2>
          <p>
            По вопросам использования сервиса:{" "}
            <a href="mailto:sauranbaykanagat@gmail.com">sauranbaykanagat@gmail.com</a>.
          </p>
        </section>

        <footer className={styles.footer}>
          <Link href="/privacy">Политика конфиденциальности</Link>
          <Link href="/data-deletion">Удаление данных</Link>
          <Link href="/dashboard">Открыть DentalFlow</Link>
        </footer>
      </article>
    </main>
  )
}
