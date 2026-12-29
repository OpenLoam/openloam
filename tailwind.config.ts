import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";
import tailwindcssTypography from "@tailwindcss/typography";

export default {
  // Dark surface: the attribute is set by SurfaceScope, never in admin or /app.
  darkMode: ["selector", '[data-surface="dark"]'],
  content: ["./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      // No max-width steps: the content width setting is a `width` ceiling in src/index.css, so
      // that max-width stays free for the page's own limit.
      screens: {},
    },
    extend: {
      maxWidth: {
        // The one reading width for running text (blog post, service, legal pages): 36rem of text
        // (about 70-75 characters per line in the usual body fonts at normal text size) plus the container's px-4.
        reading: "38rem",
        // The widest block section, used without `container`: 72rem is more than the "narrow" content
        // width, so it carries the same ceiling itself.
        "6xl": "min(72rem, var(--content-max-w, 1400px))",
      },
      borderColor: {
        DEFAULT: "hsl(var(--border))",
      },
      colors: {
        // Discord blue, darkened from the brand's #5865F2 so that it passes 4.5:1 as text (5.73:1 on white).
        discord: {
          DEFAULT: "#4752C4",
          hover: "#3C45A5",
        },
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        deep: "hsl(var(--deep))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        success: {
          DEFAULT: "hsl(var(--success))",
          foreground: "hsl(var(--success-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      // As text, success is its own readable shade: `text-success` never gives the light button colour.
      textColor: {
        success: {
          DEFAULT: "hsl(var(--success-text))",
          foreground: "hsl(var(--success-foreground))",
        },
      },
      // Every size follows the theme's corners (Design → Theme), so square themes are square everywhere.
      // With the default 12px, xl and 2xl are the same as Tailwind's own: 12px and 16px.
      borderRadius: {
        "2xl": "calc(var(--radius) * 4 / 3)",
        xl: "var(--radius)",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        // Plain `rounded`: Tailwind's 4px, but never rounder than the theme.
        DEFAULT: "min(0.25rem, var(--radius))",
      },
      // The fallbacks sit inside var(): the variables are only set once the theme is applied, and an
      // undefined var() makes the whole declaration invalid. Same stacks as in src/index.css.
      fontFamily: {
        display: ["var(--font-heading, Avenir, 'Istok Web', system-ui, sans-serif)"],
        sans: ["var(--font-body, Avenir, 'Istok Web', system-ui, sans-serif)"],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "slide-in": {
          from: { opacity: "0", transform: "translateX(-12px)" },
          to: { opacity: "1", transform: "translateX(0)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.4s ease-out both",
        "slide-in": "slide-in 0.3s ease-out both",
      },
    },
  },
  plugins: [tailwindcssAnimate, tailwindcssTypography],
} satisfies Config;
