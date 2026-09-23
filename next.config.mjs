/**
 * Заголовки безопасности для всех страниц.
 *
 * Без `frame-ancestors` админку можно встроить невидимым фреймом в чужую
 * страницу и подсунуть владельцу клик по «Вернуть агенту» или «Отправить».
 * Полный CSP со списком скриптов здесь намеренно не задан: Next и Vercel
 * Analytics вставляют свои скрипты, и неточный список сломал бы страницы.
 */
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }]
  },
}

export default nextConfig
