# Use your own domain

Your site can run on your own address, for example www.yourname.com.

1. **Buy or own a domain** at a domain registrar.
2. **Add the domain at your hosting provider.** The provider that hosts the site shows you which DNS records to create (usually a CNAME for www and an A record for the bare domain). Create them at your registrar. It can take from minutes up to a day before the domain works.
3. **Wait for the secure certificate (https).** It is normally issued automatically once the DNS records are right. The site must use https.
4. **Tell the platform its new address.** Open **Settings** in the admin and set the **Website URL**. Emails use it for their links, so a wrong or missing value means wrong links in emails. The sitemap that helps search engines find your pages uses it too. You can submit the sitemap in Google Search Console: your address followed by `/sitemap.xml`.
5. **Update the other services that know your address**: the login service's site address and allowed redirect addresses (otherwise password reset links break), Stripe's webhook address if it contains the old address, and the domain list at your video service so videos keep playing.
6. **Email sender address.** If you send from your own domain, the email service needs the domain verified with a few DNS records before mails are delivered reliably.

Steps 2, 5 and 6 are done outside the admin. If you do not have access to them, ask whoever hosts your platform. Test by opening the new address, logging in, and sending yourself a password reset email.
