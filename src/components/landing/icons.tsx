type IconProps = {
  size?: number
}

export function WhatsAppIcon({ size = 22 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.87.5 3.63 1.4 5.15L2 22l5.1-1.5a9.85 9.85 0 0 0 4.94 1.33c5.46 0 9.91-4.45 9.91-9.92S17.5 2 12.04 2Zm5.8 14.13c-.25.7-1.45 1.34-1.99 1.4-.51.06-1.03.23-3.48-.73-2.93-1.17-4.79-4.14-4.94-4.34-.15-.2-1.18-1.57-1.18-3 0-1.42.75-2.12 1.02-2.41.27-.29.58-.36.78-.36l.56.01c.18.01.42-.07.66.5.25.6.84 2.07.92 2.22.08.15.13.32.03.51-.1.19-.15.31-.3.48-.15.17-.31.38-.44.51-.15.15-.3.31-.13.6.17.29.77 1.27 1.65 2.06 1.14 1.02 2.1 1.34 2.39 1.49.29.15.46.13.63-.05.17-.18.72-.83.91-1.12.19-.29.38-.24.63-.14.25.1 1.6.75 1.87.89.27.14.46.21.53.33.07.12.07.68-.18 1.38Z" />
    </svg>
  )
}

export function TelegramIcon({ size = 22 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.05 3.16 2.9 10.36c-1.1.44-1.09 1.06-.2 1.34l4.53 1.41 1.74 5.31c.2.55.36.77.71.77.31 0 .46-.14.66-.34l1.85-1.79 4.4 3.24c.74.42 1.24.2 1.42-.68l2.58-12.2c.26-1.15-.34-1.6-1.34-1.26ZM8.5 13.9l8.7-5.47c.4-.24.76-.11.46.16l-7.4 6.68-.29 3.1-1.47-4.37Z" />
    </svg>
  )
}

export function InstagramIcon({ size = 22 }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.3" cy="6.7" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  )
}
