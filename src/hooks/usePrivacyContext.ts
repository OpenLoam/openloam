import { useMemo } from 'react';
import { useSiteSettings } from '@/hooks/useSiteSettings';
import { useModules } from '@/hooks/useModules';
import { useInstructorBilling } from '@/hooks/useInstructorBilling';
import { useStripeConnection } from '@/hooks/useStripeConnection';
import { useRetention } from '@/hooks/useRetention';
import { usePurchaseRetention } from '@/hooks/usePurchaseRetention';
import { useHasCommentArchive } from '@/hooks/useHasCommentArchive';
import { useHasInstructorPages } from '@/hooks/useHasInstructorPages';
import { isConfigured } from '@/lib/integrations';
import type { PrivacyContext } from '@/lib/privacyPolicy';
import type { AppLanguage } from '@/lib/languages';

/**
 * The basis for the neutral privacy policy: the data controller from
 * the site settings and which sub-processors are active (modules and
 * integrations, the same sources as the rest of the site).
 */
export function usePrivacyContext(lang: AppLanguage): PrivacyContext {
  const s = useSiteSettings();
  const { isEnabled, paymentsAllowed } = useModules();
  const discordGuildId = s.discordGuildId;
  const bookingUrl = s.bookingUrl;
  const coursesOn = isEnabled('courses');
  // The public flag (`admin_settings.stripe_platform_connected`, written by stripe-connect) decides,
  // so that visitors also see the platform. The name comes only from the admin's status (the query runs only for admin).
  const { state: stripe } = useStripeConnection();
  const platformName = stripe.platformConfigured ? stripe.platformName : undefined;
  const stripePlatform = s.stripePlatformConnected ? (platformName ?? 'Stripe Connect') : undefined;
  const { retention } = useRetention();
  const { leadsMonths, logsMonths } = retention;
  const purchaseYears = usePurchaseRetention().purchaseRetention.years;
  const commentArchive = useHasCommentArchive(isEnabled('blog'));
  const instructorPages = useHasInstructorPages(coursesOn);
  // Also when the fee is turned off now: earlier invoices and card payments are still kept.
  const instructorFees = useInstructorBilling().isSetUp;
  return useMemo(() => ({
    lang,
    ownerName: s.ownerName,
    ownerOrgNr: s.ownerOrgNr,
    ownerAddress: s.ownerAddress,
    contactEmail: s.contactEmail,
    botName: s.discordBotName,
    active: {
      stripe: paymentsAllowed,
      bunny: coursesOn,
      cal: isConfigured('cal', { bookingUrl }),
      discord: isConfigured('discord', { discordGuildId }),
      turnstile: isConfigured('turnstile'),
      analytics: isConfigured('ga'),
      stripePlatform,
      campaigns: isEnabled('campaigns'),
      events: isEnabled('events'),
      services: isEnabled('services'),
      reviews: isEnabled('reviews'),
      mailProvider: s.mailProvider,
      commentArchive,
      instructorPages,
      instructorFees,
    },
    retention: { leadsMonths, logsMonths },
    purchaseYears,
  }), [lang, leadsMonths, logsMonths, purchaseYears, s.ownerName, s.ownerOrgNr, s.ownerAddress, s.contactEmail, s.discordBotName, s.mailProvider, commentArchive, instructorPages, instructorFees, paymentsAllowed, coursesOn, bookingUrl, discordGuildId, stripePlatform, isEnabled]);
}
