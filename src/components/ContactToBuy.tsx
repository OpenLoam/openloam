import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MessageCircle } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { useLanguage } from '@/hooks/useLanguage';
import { contactHref } from '@/lib/contactHref';

/**
 * Replaces the buy button when the payments module is off: paid content is shown
 * but not sold. Links to the contact page, which prefills the email subject with the
 * `om` parameter.
 */
export function ContactToBuy({
  itemTitle, size = 'lg', variant, className,
}: { itemTitle: string; size?: ButtonProps['size']; variant?: ButtonProps['variant']; className?: string }) {
  const { t } = useTranslation('common');
  const { language } = useLanguage();
  return (
    <Button asChild size={size} variant={variant} className={className}>
      <Link to={contactHref(language, itemTitle)}>
        <MessageCircle className="w-4 h-4 mr-2" />
        {t('contactToBuy')}
      </Link>
    </Button>
  );
}
