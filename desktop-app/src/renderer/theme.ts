/** Panel tokens resolve within the desktop UI. Captions keep their own palette. */
export const colors = {
  bg: {
    primary: 'var(--canvas)',
    secondary: 'var(--field)',
    tertiary: 'var(--active)',
  },
  border: {
    default: 'var(--line)',
    subtle: 'var(--inset)',
  },
  text: {
    primary: 'var(--text)',
    secondary: 'var(--label)',
    muted: 'var(--label)',
    dim: 'var(--dim)',
  },
  accent: {
    blue: 'var(--primary)',
    success: 'var(--ok)',
    error: 'var(--error)',
    warning: 'var(--warning)',
    info: 'var(--link)',
  },
  translated: '#7dd3fc',   // sky-300 — default translated text color
} as const

export const fontSize = {
  xs: '0.75rem',
  sm: '0.75rem',
  base: '0.75rem',
  md: '0.8125rem',
  lg: '0.875rem',
  xl: '1.125rem',
  '2xl': '1.25rem',
} as const

export const spacing = {
  xs: '4px',
  sm: '6px',
  md: '8px',
  lg: '12px',
  xl: '16px',
  '2xl': '20px',
} as const
