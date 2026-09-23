import { Mail, Phone } from "lucide-react"
import { Navbar } from "./Navbar"
import { CrmShowcase } from "./CrmShowcase"
import { AiChatDemo } from "./AiChatDemo"
import { DemoVideo } from "./DemoVideo"
import { WhatsAppIcon, TelegramIcon, InstagramIcon } from "./icons"
import styles from "./Landing.module.css"

/** Запись экрана для раздела «Демо» готова — тогда раздел показывается. */
const DEMO_VIDEO_READY = false

export function LandingPage() {
  return (
    <div id="top" className={styles.page}>
      <div aria-hidden="true" className={`${styles.blob} ${styles.blobA}`} />
      <div aria-hidden="true" className={`${styles.blob} ${styles.blobB}`} />
      <div aria-hidden="true" className={`${styles.blob} ${styles.blobC}`} />

      <Navbar />

      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.badge}>
            <span className={styles.badgeDot} />
            AI-администратор для стоматологии
          </div>

          <h1 className={styles.h1}>
            CRM и AI-агент, который не теряет ни одной заявки
          </h1>

          <p className={styles.lead}>
            Автоматизируем общение с пациентами, заявки и запись на приём. Агент отвечает в
            WhatsApp 24/7, подбирает время, записывает и напоминает — а вся клиника видна в
            одной CRM.
          </p>

          <div className={styles.ctaRow}>
            <a href="#ai" className={styles.btnPrimary}>
              <span className={styles.playBadge}>
                <span className={styles.playTriangleSmall} />
              </span>
              Посмотреть демо
            </a>
            <a href="#contacts" className={styles.btnSecondary}>
              Связаться со мной
            </a>
          </div>

          <div className={styles.statsRow}>
            <div className={styles.statItem}>
              <div className={styles.statValue}>24/7</div>
              <div className={styles.statLabel}>ответы пациентам</div>
            </div>
            <div className={`${styles.statItem} ${styles.statItemDivided}`}>
              <div className={styles.statValue}>&lt;30 сек</div>
              <div className={styles.statLabel}>на первый ответ</div>
            </div>
            <div className={`${styles.statItem} ${styles.statItemDivided}`}>
              <div className={styles.statValue}>RU / KZ</div>
              <div className={styles.statLabel}>два языка агента</div>
            </div>
          </div>
        </div>

        <div className={styles.heroVisual}>
          <div className={styles.dashCard}>
            <div className={styles.dashCardHead}>
              <span className={styles.trafficDot} style={{ background: "#e4b0aa" }} />
              <span className={styles.trafficDot} style={{ background: "#e8d6a8" }} />
              <span className={styles.trafficDot} style={{ background: "#a9d6c4" }} />
              <span className={styles.dashCardTitle}>DentalFlow · Обзор</span>
            </div>
            <div className={styles.dashBody}>
              <div className={styles.dashSidebar}>
                <div className={`${styles.sidebarItem} ${styles.sidebarItemActive}`}>
                  <span className={styles.sidebarDot} />
                  Обзор
                </div>
                <div className={styles.sidebarItem}>
                  <span className={styles.sidebarDot} />
                  Расписание
                </div>
                <div className={styles.sidebarItem}>
                  <span className={styles.sidebarDot} />
                  Диалоги
                </div>
                <div className={styles.sidebarItem}>
                  <span className={styles.sidebarDot} />
                  Пациенты
                </div>
                <div className={styles.sidebarItem}>
                  <span className={styles.sidebarDot} />
                  Услуги и цены
                </div>
              </div>
              <div className={styles.dashMain}>
                <div className={styles.statTiles}>
                  <div className={styles.statTile}>
                    <div className={styles.statTileLabel}>Новые заявки</div>
                    <div className={styles.statTileValue} style={{ color: "var(--l-teal)" }}>
                      7
                    </div>
                  </div>
                  <div className={styles.statTile}>
                    <div className={styles.statTileLabel}>Записей сегодня</div>
                    <div className={styles.statTileValue} style={{ color: "var(--l-blue)" }}>
                      14
                    </div>
                  </div>
                </div>
                <div className={styles.calendarCard}>
                  <div className={styles.calendarTitle}>Календарь · Чт</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                    <div className={styles.calendarRow}>
                      <span className={styles.calendarTime}>11:00</span>
                      <div className={styles.calendarBar} />
                    </div>
                    <div className={styles.calendarRow}>
                      <span className={styles.calendarTime}>14:30</span>
                      <div className={`${styles.calendarBar} ${styles.calendarBarBlue}`} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.floatChat}>
            <div className={styles.floatChatHead}>
              <span className={styles.floatChatAvatar}>AI</span>
              <div>
                <div className={styles.floatChatName}>AI-агент</div>
                <div className={styles.floatChatStatus}>онлайн</div>
              </div>
            </div>
            <div className={styles.floatChatBubble}>
              ✅ Записал на пятницу 11:00. Напомню за 2 часа 🔄
            </div>
          </div>

          <div className={styles.floatNotif}>
            <span className={styles.floatNotifIcon}>🗓</span>
            <div>
              <div className={styles.floatNotifTitle}>Новая запись</div>
              <div className={styles.floatNotifSub}>Айгерим · гигиена</div>
            </div>
          </div>
        </div>
      </header>

      <section id="crm" className={styles.section}>
        <div className={styles.sectionHead}>
          <div className={styles.eyebrow}>Как работает CRM</div>
          <h2 className={styles.h2}>Вся клиника — в одном спокойном интерфейсе</h2>
          <p className={styles.sectionLead}>
            От первой заявки в WhatsApp до статуса лечения. Выберите этап — посмотрите, что
            видит администратор.
          </p>
        </div>

        <CrmShowcase />
      </section>

      {/*
        Раздел с записью экрана показывается, когда запись готова. До этого на
        месте видео стояла заглушка «скоро», и главная кнопка «Посмотреть демо»
        вела на пустой плеер — теперь она ведёт на живую переписку с агентом.
      */}
      {DEMO_VIDEO_READY ? (
        <section id="demo" className={`${styles.section} ${styles.sectionNarrow}`}>
          <div className={styles.sectionHead} style={{ marginBottom: 34 }}>
            <div className={styles.eyebrow}>Демо</div>
            <h2 className={styles.h2}>Посмотрите, как CRM упрощает работу клиники</h2>
          </div>

          <div className={styles.demoWrap}>
            <div
              aria-hidden="true"
              className={styles.pulseAccent}
              style={{ top: -16, left: "14%" }}
            >
              <span className={styles.pulseDotCore} />
              <span className={styles.pulseRing} />
            </div>
            <div
              aria-hidden="true"
              className={`${styles.pulseAccent} ${styles.pulseAccentSmall}`}
              style={{ bottom: 24, right: -8 }}
            >
              <span className={`${styles.pulseDotCore} ${styles.pulseDotCoreBlue}`} />
              <span className={`${styles.pulseRing} ${styles.pulseRingBlue}`} />
            </div>

            <div className={`${styles.demoChip} ${styles.demoChipTop}`}>
              <span className={styles.badgeDot} />
              <span>+1 заявка → запись</span>
            </div>
            <div className={`${styles.demoChip} ${styles.demoChipBottom}`}>
              <span className={styles.demoChipIcon}>✅</span>
              <span>Пациент подтвердил</span>
            </div>

            <DemoVideo />
          </div>
        </section>
      ) : null}

      <section id="ai" className={styles.aiSection}>
        <div className={styles.aiCopy}>
          <div className={styles.eyebrow}>AI-агент</div>
          <h2 className={styles.h2}>Как отвечает AI-администратор</h2>
          <p className={styles.aiLead}>
            Быстро, вежливо и профессионально — о записи, стоимости, свободном времени и
            услугах. С переносами строк и уместным эмодзи, а не сплошной лентой.
          </p>
          <div className={styles.featureList}>
            <div className={styles.featureRow}>
              <span className={styles.featureIcon}>💰</span>
              <span className={styles.featureText}>Называет реальные цены из прайса клиники</span>
            </div>
            <div className={styles.featureRow}>
              <span className={`${styles.featureIcon} ${styles.featureIconBlue}`}>🗓</span>
              <span className={styles.featureText}>Показывает свободные окна и записывает</span>
            </div>
            <div className={styles.featureRow}>
              <span className={styles.featureIcon}>🇰🇿</span>
              <span className={styles.featureText}>
                Понимает русский и казахский, даже с опечатками
              </span>
            </div>
          </div>
        </div>

        <div className={styles.phoneWrap}>
          <AiChatDemo />
        </div>
      </section>

      <section id="benefits" className={styles.section}>
        <div className={styles.sectionHead} style={{ marginBottom: 40 }}>
          <div className={styles.eyebrow}>Преимущества</div>
          <h2 className={styles.h2}>Меньше рутины — больше визитов</h2>
        </div>

        <div className={styles.benefitsGrid}>
          <div className={styles.benefitCard}>
            <div className={styles.benefitIndex}>01</div>
            <h3 className={styles.benefitTitle}>Не терять заявки</h3>
            <p className={styles.benefitText}>
              Каждое обращение из WhatsApp попадает в CRM и получает ответ — ничего не
              теряется в переписке.
            </p>
          </div>
          <div className={styles.benefitCard}>
            <div className={styles.benefitIndex}>02</div>
            <h3 className={styles.benefitTitle}>Отвечать 24/7</h3>
            <p className={styles.benefitText}>
              Агент на связи ночью и в выходные — пациент получает ответ за секунды, а не на
              следующий день.
            </p>
          </div>
          <div className={styles.benefitCard}>
            <div className={styles.benefitIndex}>03</div>
            <h3 className={styles.benefitTitle}>Записывать автоматически</h3>
            <p className={styles.benefitText}>
              Подбор свободного времени, запись, перенос и отмена — прямо в переписке, без
              администратора.
            </p>
          </div>
          <div className={styles.benefitCard}>
            <div className={styles.benefitIndex}>04</div>
            <h3 className={styles.benefitTitle}>Разгрузить администраторов</h3>
            <p className={styles.benefitText}>
              Рутинные вопросы берёт на себя агент. Человек подключается только к сложным
              случаям.
            </p>
          </div>
          <div className={`${styles.benefitCard} ${styles.benefitAccent}`}>
            <div className={styles.benefitIndex}>05</div>
            <h3 className={styles.benefitTitle}>Повышать конверсию</h3>
            <p className={styles.benefitText}>
              Быстрый ответ и удобная запись превращают обращения в реальные визиты.
            </p>
          </div>
        </div>
      </section>

      <section id="contacts" className={styles.section}>
        <div className={styles.ctaBanner}>
          <div aria-hidden="true" className={styles.ctaBlobA} />
          <div aria-hidden="true" className={styles.ctaBlobB} />

          <div className={styles.ctaHead}>
            <h2 className={styles.ctaTitle}>
              Автоматизируйте работу вашей стоматологии уже сегодня
            </h2>
            <p className={styles.ctaLead}>
              Напишите удобным способом — покажу демо и подключу AI-агента к вашей клинике.
            </p>
          </div>

          <div className={styles.contactGrid}>
            <a href="tel:+77004304030" className={styles.contactTile}>
              <span className={styles.contactIconWrap}>
                <Phone size={22} aria-hidden="true" />
              </span>
              <span className={styles.contactText}>
                <span className={styles.contactLabel}>Позвонить</span>
                <span className={styles.contactValue}>+7 700 430 4030</span>
              </span>
            </a>
            <a
              href="https://t.me/Shaaankk"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.contactTile}
            >
              <span className={styles.contactIconWrap}>
                <TelegramIcon size={22} />
              </span>
              <span className={styles.contactText}>
                <span className={styles.contactLabel}>Telegram</span>
                <span className={styles.contactValue}>@Shaaankk</span>
              </span>
            </a>
            <a
              href="https://instagram.com/Kanaagaat"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.contactTile}
            >
              <span className={styles.contactIconWrap}>
                <InstagramIcon size={22} />
              </span>
              <span className={styles.contactText}>
                <span className={styles.contactLabel}>Instagram</span>
                <span className={styles.contactValue}>@Kanaagaat</span>
              </span>
            </a>
            <a href="mailto:sauranbaykanagat@gmail.com" className={styles.contactTile}>
              <span className={styles.contactIconWrap}>
                <Mail size={22} aria-hidden="true" />
              </span>
              <span className={styles.contactText}>
                <span className={styles.contactLabel}>Email</span>
                <span className={styles.contactValue} style={{ fontSize: 12.5 }}>
                  sauranbaykanagat@gmail.com
                </span>
              </span>
            </a>
          </div>

          <div className={styles.whatsappRow}>
            <a
              href="https://wa.me/77004304030"
              target="_blank"
              rel="noopener noreferrer"
              className={styles.whatsappBtn}
            >
              <WhatsAppIcon size={21} />
              Написать в WhatsApp
            </a>
          </div>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <span className={styles.navLogoMark}>DF</span>
            DentalFlow
          </div>
          <div className={styles.footerText}>
            CRM и AI-агент для стоматологий · DentalFlow © {new Date().getFullYear()}
          </div>
        </div>
      </footer>
    </div>
  )
}
