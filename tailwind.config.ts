import type { Config } from "tailwindcss";
import animate from "tailwindcss-animate";

export default {
    darkMode: ["class"],
    content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      transitionTimingFunction: {
        // The house easing: fast out of the gate, settles without bouncing.
        // Named once here because the arbitrary-value form is ambiguous to
        // Tailwind's parser and warns on every build.
        swift: 'cubic-bezier(0.2, 0, 0, 1)',
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        display: ["var(--font-display)", "var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      colors: {
        // The neutral scale every page uses (gray-* appears ~1900 times), set to
        // the website's: zinc at the light end for text and lines, the login
        // screen's navy at the dark end for surfaces. Changing it here restyles
        // every page at once.
        gray: {
          50: '#fafafa',
          100: '#f4f4f5',
          200: '#e4e4e7',
          300: '#d4d4d8',
          400: '#a1a1aa',
          500: '#71717a',
          600: '#52525b',
          700: '#2a3245',
          800: '#171e30',
          900: '#0b1120',
          950: '#05080f',
        },
        // The brand spectrum (docs/design.md). Tailwind order: 50/100 light,
        // 900/950 dark. Used for gradients, art and charts; `accent` is the one
        // for actions.
        'neon-pink': { 100: '#fdd4e6', 200: '#fca8ce', 300: '#fa7db5', 400: '#f9529d', 500: '#f72585', 600: '#dc0868', 700: '#a5064e', 800: '#6e0434', 900: '#37021a' },
        'raspberry-plum': { 100: '#f8c9f1', 200: '#f193e3', 300: '#ea5dd5', 400: '#e326c7', 500: '#b5179e', 600: '#90137e', 700: '#6c0e5e', 800: '#48093f', 900: '#24051f' },
        'indigo-bloom': { 100: '#e5c3fc', 200: '#cb86f9', 300: '#b14af6', 400: '#980df4', 500: '#7209b7', 600: '#5c0794', 700: '#45056f', 800: '#2e034a', 900: '#170225' },
        'ultrasonic-blue': { 100: '#dcc2fb', 200: '#ba84f7', 300: '#9747f3', 400: '#750fea', 500: '#560bad', 600: '#45098a', 700: '#340768', 800: '#230445', 900: '#110223' },
        'true-azure': { 100: '#d7c1fb', 200: '#af83f6', 300: '#8745f2', 400: '#6210e5', 500: '#480ca8', 600: '#390986', 700: '#2b0764', 800: '#1c0543', 900: '#0e0221' },
        'vivid-royal': { 100: '#d2c0fa', 200: '#a582f6', 300: '#7743f1', 400: '#4f11e0', 500: '#3a0ca3', 600: '#2e0a81', 700: '#220761', 800: '#170541', 900: '#0b0220' },
        'bright-indigo': { 100: '#d8d7f4', 200: '#b2afe9', 300: '#8b87de', 400: '#655fd3', 500: '#3f37c9', 600: '#322ca0', 700: '#252178', 800: '#191650', 900: '#0c0b28' },
        'electric-sapphire': { 100: '#dae0fc', 200: '#b4c1f8', 300: '#8fa2f5', 400: '#6a83f1', 500: '#4361ee', 600: '#153ae0', 700: '#102ca8', 800: '#0a1d70', 900: '#050f38' },
        'blue-energy': { 100: '#daeafc', 200: '#b6d5f9', 300: '#91c0f5', 400: '#6dabf2', 500: '#4895ef', 600: '#1475e5', 700: '#0f58ac', 800: '#0a3b72', 900: '#051d39' },
        'sky-aqua': { 100: '#dbf4fc', 200: '#b7eaf9', 300: '#93dff6', 400: '#70d5f3', 500: '#4cc9f0', 600: '#13b8ea', 700: '#0e8aaf', 800: '#095c75', 900: '#052e3a' },
        // Brand accent: electric sapphire #4361ee at 600, referenced as accent-*
        // everywhere. Lighter steps for dark mode text, darker for hover.
        accent: {
          50: '#eef1fd',
          100: '#dae0fc',
          200: '#b4c1f8',
          300: '#8fa2f5',
          400: '#6a83f1',
          500: '#5572f0',
          600: '#4361ee',
          700: '#2a4ae6',
          800: '#102ca8',
          900: '#0a1d70',
          950: '#050f38',
        },
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))'
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))'
        },
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))'
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))'
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))'
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))'
        },
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        chart: {
          '1': 'hsl(var(--chart-1))',
          '2': 'hsl(var(--chart-2))',
          '3': 'hsl(var(--chart-3))',
          '4': 'hsl(var(--chart-4))',
          '5': 'hsl(var(--chart-5))'
        }
      },
      // Small, near-square corners everywhere (docs/design.md). rounded-full is
      // for true circles only: dots, avatars, spinners.
      borderRadius: {
        none: '0',
        sm: '2px',
        DEFAULT: '3px',
        md: '3px',
        lg: '4px',
        xl: '5px',
        '2xl': '6px',
        '3xl': '8px',
      },
      container: {
      center: true,
      padding: {
        DEFAULT: '1rem',
        sm: '2rem',
        lg: '4rem',
        xl: '5rem',
        '2xl': '6rem',
      },
      screens: {
        sm: '640px',
        md: '768px',
        lg: '1024px',
        xl: '1280px',
        '2xl': '1536px',
      },
      },
    }
  },
  plugins: [animate],
} satisfies Config;
