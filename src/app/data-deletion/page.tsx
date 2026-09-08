import type { Metadata } from "next"
import Link from "next/link"
import styles from "../legal-pages.module.css"

export const metadata: Metadata = {
  title: "Удаление данных — ИП Баубекова",
  description: "Инструкция по удалению данных из DentalFlow.",
}

export default function DataDeletionPage() {
  const deletionEmail =
    "mailto:sauranbaykanagat@gmail.com?subject=%D0%A3%D0%B4%D0%B0%D0%BB%D0%B5%D0%BD%D0%B8%D0%B5%20%D0%B4%D0%B0%D0%BD%D0%BD%D1%8B%D1%85%20DentalFlow"

  return (
    <main className={styles.page}>
      <article className={styles.document}>
        <p className={styles.eyebrow}>DentalFlow · ИП Баубекова</p>
        <h1 className={styles.title}>Удаление пользовательских данных</h1>
        <p className={styles.lead}>
          Пользователь может запросить удаление переписки, контактных данных и данных
          записи, связанных с виртуальным администратором.
        </p>

        <div className={styles.meta}>
          <span>Контакт: sauranbaykanagat@gmail.com</span>
          <span>Последнее обновление: 7 сентября 2026 года</span>
        </div>

        <section className={styles.section}>
          <h2>Как отправить запрос</h2>
          <ol className={styles.steps}>
            <li>
              Напишите на{" "}
              <a href={deletionEmail}>sauranbaykanagat@gmail.com</a> с темой «Удаление
              данных DentalFlow».
            </li>
            <li>
              Укажите номер WhatsApp, использованный в диалоге, и какие данные требуется
              удалить. Не прикладывайте удостоверение личности или медицинские документы.
            </li>
            <li>
              При необходимости мы запросим безопасное подтверждение владения номером.
            </li>
            <li>
              После проверки удалим доступные данные и сообщим о результате в сроки,
              предусмотренные применимым законодательством.
            </li>
          </ol>
        </section>

        <section className={styles.section}>
          <h2>Что будет удалено</h2>
          <ul>
            <li>история диалога, находящаяся под контролем ИП Баубекова;</li>
            <li>контактные сведения и данные заявки или записи;</li>
            <li>технические связи между профилем WhatsApp и диалогом DentalFlow.</li>
          </ul>
          <p>
            Отдельные сведения могут сохраняться, если этого требует закон, разрешение
            спора или защита безопасности. Данные, самостоятельно обрабатываемые Meta,
            OpenAI или другими поставщиками, удаляются по их собственным правилам.
          </p>
        </section>

        <aside className={styles.notice}>
          Можно также написать в текущий WhatsApp-диалог фразу «удалить мои данные» —
          администратор уточнит дальнейшие действия.
        </aside>

        <footer className={styles.footer}>
          <Link href="/privacy">Политика конфиденциальности</Link>
          <Link href="/terms">Условия использования</Link>
          <Link href="/dashboard">Открыть DentalFlow</Link>
        </footer>
      </article>
    </main>
  )
}
