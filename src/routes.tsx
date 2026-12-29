import { createRoutesFromElements, matchRoutes, Route } from "react-router-dom";
import { PreviewEntry } from "@/components/SiteLockGate";
import { HomeRedirect } from "@/components/HomeRedirect";
import { INSTALLED_CODES } from "@/lib/languages";
import { lazyPage, type LazyComponent } from "@/lib/lazyPage";
import { currentPath } from "@/lib/routes";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";

/**
 * All routes. The start page and the 404 page are in the first load; every other page is fetched when it
 * is opened. New page: `const X = lazyPage(() => import("./pages/X"))` and a `<Route>` below.
 */
const Courses = lazyPage(() => import("./pages/Courses"));
const CoursePage = lazyPage(() => import("./pages/CoursePage"));
const Instructors = lazyPage(() => import("./pages/Instructors"));
const InstructorPage = lazyPage(() => import("./pages/InstructorPage"));
const Login = lazyPage(() => import("./pages/Login"));
const Signup = lazyPage(() => import("./pages/Signup"));
const AppDashboard = lazyPage(() => import("./pages/AppDashboard"));
const AppCourse = lazyPage(() => import("./pages/AppCourse"));
const AppLesson = lazyPage(() => import("./pages/AppLesson"));
const AppProfile = lazyPage(() => import("./pages/AppProfile"));
const Admin = lazyPage(() => import("./pages/Admin"));
const Services = lazyPage(() => import("./pages/Services"));
const ServicePage = lazyPage(() => import("./pages/ServicePage"));
const Blog = lazyPage(() => import("./pages/Blog"));
const BlogPost = lazyPage(() => import("./pages/BlogPost"));
const About = lazyPage(() => import("./pages/About"));
const Community = lazyPage(() => import("./pages/Community"));
const Contact = lazyPage(() => import("./pages/Contact"));
const PrivacyPolicy = lazyPage(() => import("./pages/PrivacyPolicy"));
const Terms = lazyPage(() => import("./pages/Terms"));
const Accessibility = lazyPage(() => import("./pages/Accessibility"));
const License = lazyPage(() => import("./pages/License"));
const VerifyCertificate = lazyPage(() => import("./pages/VerifyCertificate"));
const Unsubscribe = lazyPage(() => import("./pages/Unsubscribe"));
const ConfirmNewsletter = lazyPage(() => import("./pages/ConfirmNewsletter"));
const ForgotPassword = lazyPage(() => import("./pages/ForgotPassword"));
const NewPassword = lazyPage(() => import("./pages/NewPassword"));
const AuthConfirm = lazyPage(() => import("./pages/AuthConfirm"));
const CampaignPage = lazyPage(() => import("./pages/CampaignPage"));
const BlockPage = lazyPage(() => import("./pages/BlockPage"));

/**
 * The public pages, under every installed language: `/sv/courses`, `/en/courses`. The words are the ones in
 * src/lib/routes.ts. Addresses without a language are redirected before they get here (AddressGate).
 */
const publicPages = (lang: string) => (
  <Route key={lang} path={`/${lang}`}>
    <Route index element={<Index />} />
    <Route path="courses" element={<Courses />} />
    <Route path="courses/:slug" element={<CoursePage />} />
    <Route path="instructors" element={<Instructors />} />
    <Route path="instructors/:slug" element={<InstructorPage />} />
    <Route path="services" element={<Services />} />
    <Route path="services/:slug" element={<ServicePage />} />
    <Route path="blog" element={<Blog />} />
    <Route path="blog/:slug" element={<BlogPost />} />
    <Route path="about" element={<About />} />
    <Route path="community" element={<Community />} />
    <Route path="contact" element={<Contact />} />
    <Route path="privacy" element={<PrivacyPolicy />} />
    <Route path="terms" element={<Terms />} />
    <Route path="accessibility" element={<Accessibility />} />
    <Route path="license" element={<License />} />
    <Route path="page/:slug" element={<BlockPage />} />
    <Route path="campaign/:slug" element={<CampaignPage />} />
  </Route>
);

export const pageRoutes = (
  <>
    <Route path="/" element={<HomeRedirect />} />
    {INSTALLED_CODES.map(publicPages)}

    {/* Pages without a language in the address (NEUTRAL_PAGES in src/lib/routes.ts), with their Swedish aliases */}
    <Route path="/login" element={<Login />} />
    <Route path="/signup" element={<Signup />} />
    <Route path="/unsubscribe" element={<Unsubscribe />} />
    <Route path="/avregistrering" element={<Unsubscribe />} />
    <Route path="/confirm-subscription" element={<ConfirmNewsletter />} />
    <Route path="/bekrafta-prenumeration" element={<ConfirmNewsletter />} />
    <Route path="/forgot-password" element={<ForgotPassword />} />
    <Route path="/glomt-losenord" element={<ForgotPassword />} />
    <Route path="/new-password" element={<NewPassword />} />
    <Route path="/nytt-losenord" element={<NewPassword />} />
    <Route path="/auth/confirm" element={<AuthConfirm />} />
    <Route path="/certificate/:id" element={<VerifyCertificate />} />
    <Route path="/intyg/:id" element={<VerifyCertificate />} />

    {/* Authenticated routes */}
    <Route path="/app" element={<AppDashboard />} />
    <Route path="/app/course/:slug" element={<AppCourse />} />
    <Route path="/app/kurs/:slug" element={<AppCourse />} />
    <Route path="/app/lesson/:id" element={<AppLesson />} />
    <Route path="/app/lektion/:id" element={<AppLesson />} />
    <Route path="/app/profile" element={<AppProfile />} />
    <Route path="/app/profil" element={<AppProfile />} />

    {/* Preview when the site is locked (see SiteLockGate) */}
    <Route path="/forhandsvisning/:token" element={<PreviewEntry />} />
    <Route path="/preview/:token" element={<PreviewEntry />} />

    {/* Admin routes */}
    <Route path="/admin" element={<Admin />} />

    {/* 404 */}
    <Route path="*" element={<NotFound />} />
  </>
);

/** Starts fetching the page for an address at once, instead of after the site's settings have been read. */
export function preloadPage(pathname: string): void {
  const match = matchRoutes(createRoutesFromElements(pageRoutes), currentPath(pathname))?.at(-1);
  const type = (match?.route.element as { type?: Partial<LazyComponent<object>> } | undefined)?.type;
  type?.preload?.().catch(() => { /* shown by Suspense when the page is opened */ });
}
