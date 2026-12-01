/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      // The whole neutral ramp is CSS-variable driven so one `data-theme`
      // switch on <html> flips dark ↔ light. Class NAMES stay unchanged (E2E
      // selectors rely on bg-gray-800 / -750 / ...) — only resolved colours
      // change. Values are space-separated RGB channels so Tailwind opacity
      // modifiers (bg-gray-800/70) keep working in both themes.
      colors: {
        app: 'rgb(var(--c-app) / <alpha-value>)',
        gray: {
          50:  'rgb(var(--g-50) / <alpha-value>)',
          100: 'rgb(var(--g-100) / <alpha-value>)',
          200: 'rgb(var(--g-200) / <alpha-value>)',
          300: 'rgb(var(--g-300) / <alpha-value>)',
          400: 'rgb(var(--g-400) / <alpha-value>)',
          500: 'rgb(var(--g-500) / <alpha-value>)',
          600: 'rgb(var(--g-600) / <alpha-value>)',
          700: 'rgb(var(--g-700) / <alpha-value>)',
          750: 'rgb(var(--g-750) / <alpha-value>)',
          800: 'rgb(var(--g-800) / <alpha-value>)',
          850: 'rgb(var(--g-850) / <alpha-value>)',
          900: 'rgb(var(--g-900) / <alpha-value>)',
          950: 'rgb(var(--g-950) / <alpha-value>)',
        },
        accent: {
          DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)',
          hover:   'rgb(var(--c-accent-hover) / <alpha-value>)',
          soft:    'rgb(var(--c-accent) / 0.15)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'PingFang SC', 'Microsoft YaHei', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      fontSize: {
        '2xs': ['11px', '16px'],
      },
      boxShadow: {
        panel: '0 8px 30px rgba(0,0,0,0.35)',
        popover: '0 16px 48px rgba(0,0,0,0.55)',
        // Soft top-edge highlight + ambient lift — the two things that make
        // a flat dark card read as "designed" instead of "a rectangle".
        card: 'inset 0 1px 0 rgba(255,255,255,0.06), 0 1px 2px rgba(0,0,0,0.25)',
        lift: 'inset 0 1px 0 rgba(255,255,255,0.09), 0 10px 30px rgba(0,0,0,0.45)',
        glow: '0 0 0 1px rgba(109,116,232,0.4), 0 8px 24px rgba(109,116,232,0.15)',
      },
      backgroundImage: {
        // Subtle light-from-top gradient for elevated cards.
        'card-sheen': 'linear-gradient(180deg, rgba(255,255,255,0.035) 0%, rgba(255,255,255,0) 55%)',
        'accent-glow': 'radial-gradient(circle at 15% 0%, rgba(109,116,232,0.13), transparent 60%)',
      },
      transitionTimingFunction: {
        swift: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      },
    },
  },
  plugins: [],
};
