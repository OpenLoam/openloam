import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import { resolve } from "path";
import { fileURLToPath } from "url";
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import { applyHtmlMeta } from "./src/lib/htmlMeta";
import { buildRobotsTxt } from "./src/lib/robotsTxt";
import tailwindConfig from "./tailwind.config";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// https://vitejs.dev/config/
// Fills {{PLACEHOLDERS}} in index.html from VITE_* variables (see src/lib/htmlMeta.ts).
const htmlMeta = (mode: string): Plugin => ({
  name: "html-meta",
  transformIndexHtml: (html) => applyHtmlMeta(html, { ...loadEnv(mode, __dirname, "VITE_"), ...process.env }),
});

// robots.txt with the installation's sitemap address (see src/lib/robotsTxt.ts).
const robotsTxt = (mode: string): Plugin => {
  const text = () => buildRobotsTxt({ ...loadEnv(mode, __dirname, "VITE_"), ...process.env });
  return {
    name: "robots-txt",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "robots.txt", source: text() });
    },
    configureServer(server) {
      server.middlewares.use("/robots.txt", (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(text());
      });
    },
  };
};

export default defineConfig(({ mode }) => ({
  root: __dirname,
  css: {
    postcss: {
      plugins: [
        // tailwind.config.ts is the only config. Its content globs are relative to the repo root;
        // made absolute here so they don't depend on the working directory (git worktrees).
        tailwindcss({
          ...tailwindConfig,
          content: tailwindConfig.content.map((glob) => resolve(__dirname, glob)),
        }),
        autoprefixer(),
      ],
    },
  },
  build: {
    // The browsers Vite 5 built for. The default since Vite 7 is newer (e.g. Safari 16.4), which would
    // shut out visitors with older phones.
    target: ["es2020", "chrome87", "edge88", "firefox78", "safari14"],
  },
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), htmlMeta(mode), robotsTxt(mode)],
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
}));
