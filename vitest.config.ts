import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { availablePacks, generate } from "./scripts/lang/lib.mjs";

// The tests see every pack in language-packs/, whatever this site has installed (languages.json).
const packModules = Object.fromEntries(
  Object.entries(generate(__dirname, availablePacks(__dirname))).map(([file, code]) => [path.resolve(__dirname, file), code]),
);
const allPacks = {
  name: "all-language-packs",
  enforce: "pre" as const,
  load: (id: string) => packModules[id.split("?")[0]],
};


// In the app the admin texts are loaded with admin (src/i18n/adminTexts.ts). A component test does not go
// through the page that loads them, so here they come with '@/i18n'. That the app loads them where they
// are needed is checked in src/test/firstLoad.test.ts.
const adminTexts = {
  name: "admin-texts-in-tests",
  enforce: "pre" as const,
  transform: (code: string, id: string) =>
    id.split("?")[0] === path.resolve(__dirname, "src/i18n/index.ts")
      ? `${code}
import testEnAdmin from './locales/en/admin.json';
import { ADMIN_PACK_TEXTS as testAdminPacks } from './installedAdminPacks.generated';
i18n.addResourceBundle('en', 'admin', testEnAdmin);
for (const [code, texts] of Object.entries(testAdminPacks)) i18n.addResourceBundle(code, 'admin', texts.admin ?? {});`
      : undefined,
};

export default defineConfig({
  plugins: [allPacks, adminTexts, react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    // Hermetic test values so that the client (src/integrations/supabase/client.ts)
    // can be imported without .env. The production code still throws if the values are missing.
    env: {
      VITE_SUPABASE_URL: "http://localhost:54321",
      VITE_SUPABASE_ANON_KEY: "test-anon-key",
    },
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
