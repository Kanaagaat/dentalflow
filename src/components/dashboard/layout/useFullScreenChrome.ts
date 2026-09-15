"use client"

import { useEffect } from "react"

/**
 * Экран, которому нужен весь телефон: нижняя панель разделов уходит, пока он
 * открыт.
 *
 * Такие экраны бывают не только отдельными страницами (там панель убирает сам
 * DashboardShell по адресу), но и состоянием внутри страницы — открытая
 * переписка живёт по тому же адресу, что и список диалогов. Флаг ставится на
 * <body>, потому что панель отрисована в другой ветке дерева: пробрасывать до
 * неё состояние пришлось бы через весь каркас ради одного булева значения.
 */
export function useFullScreenChrome(isFullScreen: boolean): void {
  useEffect(() => {
    if (!isFullScreen) return
    document.body.dataset.tabBar = "hidden"
    return () => {
      delete document.body.dataset.tabBar
    }
  }, [isFullScreen])
}
