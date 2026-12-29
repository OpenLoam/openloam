# Connect Stripe

Stripe handles card payments for courses, services and events. Without it you can still run free courses and events.

1. Create an account at Stripe and complete their identity and bank details. Start in test mode so you can try a purchase without real money.
2. The platform needs two things from your Stripe account: a secret key, and a signing key for a webhook. These are secret and are never entered in the admin. They are set up on the server by whoever installed or hosts your platform. Send them that task or ask support.
3. In Stripe, create a webhook that points to your platform's payment endpoint, as told by whoever hosts it.
4. Open **Connections** in the admin. The Integrations card shows what is configured. Stripe shows as "checked on the server" because the browser cannot see the keys.
5. Try a test purchase with one of Stripe's test cards before you switch to live keys.

## Tax

On the **Payments** tab, in the **Payment settings** section, you set your tax profile: country, rate, name (for example VAT), whether prices include tax, and whether you are tax registered. The simplest choice is prices including tax. Then the price is the total.

If you let Stripe Tax calculate the tax, it must be enabled in your Stripe account and it costs extra per payment. Prices excluding tax also need tax registrations in Stripe.

## If you do not want to sell yet

You can turn the payments module off under **Settings** → Modules. The Payments tab, with the tax profile, is then hidden. Paid content stays visible but without prices and buy buttons, with a Contact button instead. People who have already bought keep their access.

Refunds are made from the **Payments** tab. They go through Stripe and cannot be undone.
