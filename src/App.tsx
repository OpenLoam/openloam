import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Suspense } from "react";
import { BrowserRouter, Routes } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { CookieBanner } from "@/components/CookieBanner";
import { DemoBanner } from "@/components/DemoBanner";
import { Analytics } from "@/components/Analytics";
import { RouteAnnouncer } from "@/components/RouteAnnouncer";
import { ScrollToTop } from "@/components/ScrollToTop";
import { SkipLink } from "@/components/SkipLink";
import { useH5pResize } from "@/hooks/useH5pResize";
import { useEmbedGate } from "@/hooks/useEmbedGate";
import { usePrintImages } from "@/hooks/usePrintImages";
import { ThemeInjector } from "@/components/ThemeInjector";
import { SurfaceScope } from "@/components/SurfaceScope";
import { MotionScope } from "@/components/MotionScope";
import { FaviconInjector } from "@/components/FaviconInjector";
import { SiteLockGate } from "@/components/SiteLockGate";
import { AddressGate } from "@/components/AddressGate";
import { ModuleGate } from "@/components/ModuleGate";
import { LeaveGuard } from "@/components/LeaveGuard";
import { ChunkStatus } from "@/components/ChunkStatus";
import { PageLoading } from "@/components/PageLoading";
import { pageRoutes } from "./routes";

/** Listener that gives H5P embeds automatic height. */
const H5pResizer = () => {
  useH5pResize();
  useEmbedGate(); // click-to-load for embeds inside sanitized HTML
  usePrintImages(); // images that load when needed must be there on paper
  return null;
};

const App = () => (
  <TooltipProvider>
      <SkipLink />
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <LeaveGuard>
        <AuthProvider>
          <LanguageProvider>
            <ThemeInjector />
            <SurfaceScope />
            <MotionScope />
            <FaviconInjector />
            <ScrollToTop />
            <RouteAnnouncer />
            <ChunkStatus />
            <H5pResizer />
            <Analytics />
            <CookieBanner />
            <DemoBanner />
            <SiteLockGate>
            <AddressGate>
            <ModuleGate>
            <Suspense fallback={<PageLoading />}>
              <Routes>{pageRoutes}</Routes>
            </Suspense>
            </ModuleGate>
            </AddressGate>
            </SiteLockGate>
          </LanguageProvider>
        </AuthProvider>
        </LeaveGuard>
      </BrowserRouter>
    </TooltipProvider>
);

export default App;
