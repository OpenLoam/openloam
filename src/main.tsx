import './i18n';
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import App from "./App.tsx";
import { preloadPage } from "./routes";
// The default font's weights are loaded statically (self-hosted) so that the base font is always
// available without a network dependency on Google Fonts. Other fonts are loaded dynamically.
import "@fontsource/istok-web/latin-400.css";
import "@fontsource/istok-web/latin-700.css";
import "@fontsource/istok-web/latin-ext-400.css";
import "@fontsource/istok-web/latin-ext-700.css";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes cache
      retry: 1,
    },
  },
});

preloadPage(window.location.pathname);

createRoot(document.getElementById("root")!).render(
  <HelmetProvider>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </HelmetProvider>
);
