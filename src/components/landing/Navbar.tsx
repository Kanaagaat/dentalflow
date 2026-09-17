"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { Menu, X } from "lucide-react"
import styles from "./Landing.module.css"

const LINKS = [
  { href: "#crm", label: "Как работает" },
  { href: "#demo", label: "Демо" },
  { href: "#ai", label: "AI-агент" },
  { href: "#benefits", label: "Преимущества" },
]

export function Navbar() {
  const sheetRef = useRef<HTMLDialogElement>(null)
  const [isOpen, setIsOpen] = useState(false)

  function openMenu() {
    sheetRef.current?.showModal()
    setIsOpen(true)
  }

  function closeMenu() {
    sheetRef.current?.close()
  }

  return (
    <nav className={styles.nav}>
      <div className={styles.navInner}>
        <a href="#top" className={styles.navBrand}>
          <span className={styles.navLogoMark}>DF</span>
          <span className={styles.navBrandText}>DentalFlow</span>
        </a>

        <div className={styles.navLinks}>
          {LINKS.map((link) => (
            <a key={link.href} href={link.href} className={styles.navLink}>
              {link.label}
            </a>
          ))}
        </div>

        <div className={styles.navActions}>
          <Link href="/login" className={styles.navLoginLink}>
            Войти
          </Link>
          <a href="#contacts" className={styles.navCta}>
            Связаться
          </a>
        </div>

        <button
          type="button"
          className={styles.navToggle}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-label="Открыть меню"
          onClick={openMenu}
        >
          <Menu size={22} aria-hidden="true" />
        </button>
      </div>

      {/* <dialog> даёт фокус-трап и закрытие по Esc бесплатно — тот же приём,
          что в MobileNav дашборда, только лист открывается сверху, а не снизу. */}
      <dialog
        ref={sheetRef}
        className={styles.mobileSheet}
        aria-label="Меню"
        onClose={() => setIsOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeMenu()
        }}
      >
        <div className={styles.mobileSheetBody}>
          <div className={styles.mobileSheetHead}>
            <span className={styles.navBrandText}>DentalFlow</span>
            <button
              type="button"
              className={styles.mobileSheetClose}
              aria-label="Закрыть"
              onClick={closeMenu}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>

          <ul className={styles.mobileLinks}>
            {LINKS.map((link) => (
              <li key={link.href}>
                <a href={link.href} className={styles.mobileLink} onClick={closeMenu}>
                  {link.label}
                </a>
              </li>
            ))}
          </ul>

          <div className={styles.mobileActions}>
            <Link href="/login" className={styles.navLoginLink} onClick={closeMenu}>
              Войти
            </Link>
            <a href="#contacts" className={styles.navCta} onClick={closeMenu}>
              Связаться
            </a>
          </div>
        </div>
      </dialog>
    </nav>
  )
}
