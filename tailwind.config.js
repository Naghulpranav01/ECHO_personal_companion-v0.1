/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Theme-reactive ink scale: 950 is the page, 900 raised surfaces.
        ink: {
          950: 'rgb(var(--c-ink-950) / <alpha-value>)',
          900: 'rgb(var(--c-ink-900) / <alpha-value>)',
          850: 'rgb(var(--c-ink-850) / <alpha-value>)',
          800: 'rgb(var(--c-ink-800) / <alpha-value>)',
          700: 'rgb(var(--c-ink-700) / <alpha-value>)',
          600: 'rgb(var(--c-ink-600) / <alpha-value>)',
        },
        // Headings and primary text.
        forest: {
          950: 'rgb(var(--c-forest-950) / <alpha-value>)',
          900: 'rgb(var(--c-forest-900) / <alpha-value>)',
          800: 'rgb(var(--c-forest-800) / <alpha-value>)',
          700: 'rgb(var(--c-forest-700) / <alpha-value>)',
          600: 'rgb(var(--c-forest-600) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--accent) / <alpha-value>)',
          soft: 'rgb(var(--accent) / 0.12)',
          line: 'rgb(var(--accent) / 0.35)',
        },
        accent2: 'rgb(var(--accent-2) / <alpha-value>)',
        ice: '#b98a34',
        mist: {
          100: 'rgb(var(--c-mist-100) / <alpha-value>)',
          200: 'rgb(var(--c-mist-200) / <alpha-value>)',
          300: 'rgb(var(--c-mist-300) / <alpha-value>)',
          400: 'rgb(var(--c-mist-400) / <alpha-value>)',
          500: 'rgb(var(--c-mist-500) / <alpha-value>)',
          600: 'rgb(var(--c-mist-600) / <alpha-value>)',
          700: 'rgb(var(--c-mist-700) / <alpha-value>)',
        },
        // Status tones stay legible on both light paper and dark obsidian.
        emerald: {
          200: 'rgb(var(--c-emerald-200) / <alpha-value>)',
          300: 'rgb(var(--c-emerald-300) / <alpha-value>)',
          400: 'rgb(var(--c-emerald-400) / <alpha-value>)',
          500: 'rgb(var(--c-emerald-500) / <alpha-value>)',
        },
        rose: {
          200: 'rgb(var(--c-rose-200) / <alpha-value>)',
          300: 'rgb(var(--c-rose-300) / <alpha-value>)',
          400: 'rgb(var(--c-rose-400) / <alpha-value>)',
          500: 'rgb(var(--c-rose-500) / <alpha-value>)',
        },
        amber: {
          200: 'rgb(var(--c-amber-200) / <alpha-value>)',
          300: 'rgb(var(--c-amber-300) / <alpha-value>)',
          400: 'rgb(var(--c-amber-400) / <alpha-value>)',
          500: 'rgb(var(--c-amber-500) / <alpha-value>)',
        },
        sky: {
          200: 'rgb(var(--c-sky-200) / <alpha-value>)',
          300: 'rgb(var(--c-sky-300) / <alpha-value>)',
          400: 'rgb(var(--c-sky-400) / <alpha-value>)',
          500: 'rgb(var(--c-sky-500) / <alpha-value>)',
        },
        violet: {
          300: 'rgb(var(--c-violet-300) / <alpha-value>)',
          400: 'rgb(var(--c-violet-400) / <alpha-value>)',
          500: 'rgb(var(--c-violet-500) / <alpha-value>)',
        },
        cyan: {
          300: 'rgb(var(--c-cyan-300) / <alpha-value>)',
          400: 'rgb(var(--c-cyan-400) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 40px -8px rgb(var(--accent) / 0.4)',
        'glow-sm': '0 0 18px -4px rgb(var(--accent) / 0.32)',
        panel: '0 24px 60px -32px rgba(70, 56, 24, 0.4)',
        inset: 'inset 0 1px 0 0 rgba(255, 255, 255, 0.75)',
      },
      keyframes: {
        'spin-slow': { to: { transform: 'rotate(360deg)' } },
        'spin-rev': { to: { transform: 'rotate(-360deg)' } },
        breathe: { '0%,100%': { opacity: '0.55', transform: 'scale(1)' }, '50%': { opacity: '1', transform: 'scale(1.04)' } },
        'pulse-ring': {
          '0%': { transform: 'scale(0.55)', opacity: '0' },
          '12%': { opacity: '0.55' },
          '100%': { transform: 'scale(1.55)', opacity: '0' },
        },
        float: { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-10px)' } },
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
        drift: { '0%,100%': { transform: 'translate3d(0,0,0) scale(1)' }, '50%': { transform: 'translate3d(2%, -3%, 0) scale(1.08)' } },
        wave: { '0%,100%': { transform: 'scaleY(0.25)' }, '50%': { transform: 'scaleY(1)' } },
        dash: { to: { strokeDashoffset: '-240' } },
        scanline: { '0%': { transform: 'translateY(-120%)' }, '100%': { transform: 'translateY(120%)' } },
        blink: { '0%,100%': { opacity: '1' }, '50%': { opacity: '0.15' } },
        sheen: { '0%': { transform: 'translateX(-120%)' }, '100%': { transform: 'translateX(220%)' } },
      },
      animation: {
        'spin-slow': 'spin-slow 18s linear infinite',
        'spin-rev': 'spin-rev 26s linear infinite',
        breathe: 'breathe 5s ease-in-out infinite',
        'pulse-ring': 'pulse-ring 3s cubic-bezier(0.2,0.6,0.3,1) infinite',
        float: 'float 7s ease-in-out infinite',
        shimmer: 'shimmer 1.8s linear infinite',
        drift: 'drift 24s ease-in-out infinite',
        dash: 'dash 4s linear infinite',
        scanline: 'scanline 3.4s linear infinite',
        blink: 'blink 1.6s ease-in-out infinite',
        sheen: 'sheen 3.6s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
