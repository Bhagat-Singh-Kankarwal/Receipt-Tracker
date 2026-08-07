/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        surface: 'var(--color-surface)',
        panel: 'var(--color-panel)',
        paper: 'var(--color-paper)',
        ink: 'var(--color-ink)',
        muted: 'var(--color-muted)',
        line: 'var(--color-line)',
        primary: 'var(--color-primary)',
        'primary-deep': 'var(--color-primary-deep)',
        accent: 'var(--color-accent)',
        'accent-soft': 'var(--color-accent-soft)',
        highlight: 'var(--color-highlight)',
      },
      fontFamily: {
        headline: ['Cormorant Garamond', 'serif'],
        body: ['Manrope', 'sans-serif'],
      },
      boxShadow: {
        card: '0 16px 38px rgba(0, 0, 0, 0.25)',
        lift: '0 10px 22px rgba(123, 78, 47, 0.24)',
      },
    },
  },
  plugins: [],
}
