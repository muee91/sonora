import type { Transition } from 'framer-motion'

export const BEUI_SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 36,
  mass: 0.75,
}

export const BEUI_SPRING_TACTILE: Transition = {
  type: 'spring',
  stiffness: 420,
  damping: 30,
  mass: 0.85,
}

export const BEUI_SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 290,
  damping: 28,
  mass: 0.95,
}

export const BEUI_SPRING_SHEET: Transition = {
  type: 'spring',
  stiffness: 360,
  damping: 34,
  mass: 0.9,
}

export const BEUI_SPRING_DISCLOSURE: Transition = {
  type: 'spring',
  stiffness: 400,
  damping: 36,
  mass: 0.7,
}
