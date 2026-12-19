'use client'

import { useLayoutEffect, useRef, useState } from 'react'

const scrollTo = (page, top) =>
  page.scrollTo({
    top,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'instant'
      : 'smooth',
  })

export default function useCalendarScroll(wide, dateKey) {
  const page = useRef(null)
  const limit = useRef(0)
  const folded = useRef(false)
  const schedule = useRef({ dateKey, offset: 0 })
  const [collapsed, setCollapsed] = useState(false)

  useLayoutEffect(() => {
    const node = page.current
    // При повороте через границу широкого вида мобильный список размонтируется.
    if (schedule.current.dateKey !== dateKey) schedule.current = { dateKey, offset: 0 }
    if (wide) {
      node.scrollTop = 0
      node.style.removeProperty('--vc-pinned')
      return
    }

    const header = node.querySelector('.vc-sticky')
    const grid = header.querySelector('.vc-days')
    const active = grid.querySelector('[aria-pressed="true"]')
    const legend = header.querySelector('.vc-key')
    const title = header.querySelector('.vc-title')
    let rowsHeight = 0
    let selectedTop = 0
    let previous = -1
    let timer
    let touching = false

    // Высота шапки в потоке постоянна. Меняется только видимая часть,
    // иначе браузер обнуляет прокрутку при сворачивании короткого дня.
    const paint = () => {
      const max = limit.current
      if (!max) return
      const top = Math.max(0, node.scrollTop)
      schedule.current.offset = Math.max(0, top - max)
      const offset = Math.min(max, top)
      if (previous === offset) return
      previous = offset
      const progress = offset / max
      header.style.setProperty('--vc-offset', offset + 'px')
      header.style.setProperty('--vc-shift', -selectedTop * progress + 'px')
      header.style.setProperty('--vc-grid-cut', -rowsHeight * progress + 'px')
      header.style.setProperty('--vc-fade', Math.max(0, 1 - progress * 2))
      const next = offset >= max - 1
      if (next !== folded.current) {
        folded.current = next
        setCollapsed(next)
      }
    }
    const measure = (initial = false) => {
      const oldLimit = limit.current
      const rest = initial ? schedule.current.offset : Math.max(0, node.scrollTop - oldLimit)
      rowsHeight = grid.offsetHeight - active.offsetHeight
      selectedTop = active.offsetTop
      limit.current = rowsHeight + title.offsetTop - legend.offsetTop
      node.style.setProperty('--vc-pinned', header.offsetHeight - limit.current + 'px')
      if (initial || (folded.current && oldLimit !== limit.current)) {
        node.scrollTop = folded.current ? limit.current + rest : 0
      }
      previous = -1
      paint()
    }
    const settle = () => {
      clearTimeout(timer)
      if (touching || node.scrollTop <= 0 || node.scrollTop >= limit.current - 1) return
      timer = setTimeout(() => {
        scrollTo(node, node.scrollTop >= limit.current / 2 ? limit.current : 0)
      }, 160)
    }
    const onScroll = () => {
      paint()
      settle()
    }
    const start = () => {
      touching = true
      clearTimeout(timer)
    }
    const end = () => {
      touching = false
      settle()
    }

    // При смене дня сохраняем вид, но начинаем его расписание с первой записи.
    // Открытие модалки и обновление данных этого же дня позицию не меняют.
    measure(true)
    const size = new ResizeObserver(() => measure())
    size.observe(grid)
    size.observe(header)
    node.addEventListener('scroll', onScroll, { passive: true })
    node.addEventListener('touchstart', start, { passive: true })
    node.addEventListener('touchend', end)
    node.addEventListener('touchcancel', end)
    return () => {
      size.disconnect()
      clearTimeout(timer)
      node.removeEventListener('scroll', onScroll)
      node.removeEventListener('touchstart', start)
      node.removeEventListener('touchend', end)
      node.removeEventListener('touchcancel', end)
    }
  }, [wide, dateKey])

  const toggle = () => {
    const node = page.current
    node.querySelector('.vc-day[aria-pressed="true"]')?.focus({ preventScroll: true })
    scrollTo(node, folded.current ? 0 : limit.current)
  }
  return { page, collapsed, toggle }
}
