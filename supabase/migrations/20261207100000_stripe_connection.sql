-- #289 (Stripe Connect stage 2): the single-row table stripe_connection and payments.stripe_account_id.
-- Plan: docs/plan-stripe-connect.md, sections 3.3 and 5. No code uses them yet (stages 4–5).
--
-- stripe_connection: only admin reads, only service_role writes (edge function stripe-connect).
-- No write policies and no write privileges for anon/authenticated, not even admin.

CREATE TABLE public.stripe_connection (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),  -- exactly one row
  status             text NOT NULL DEFAULT 'disconnected'
                       CHECK (status IN ('disconnected', 'connected')),
  account_id         text CHECK (account_id ~ '^acct_[A-Za-z0-9]+$'),
  livemode           boolean,
  active             boolean NOT NULL DEFAULT false,  -- new purchases go via the platform
  connected_at       timestamptz,
  connected_by       uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  pending_state_hash text,                            -- sha256 of the nonce, single use
  pending_expires_at timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'connected' OR (account_id IS NOT NULL AND livemode IS NOT NULL)),
  CHECK (NOT active OR status = 'connected')
);

ALTER TABLE public.stripe_connection ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stripe_connection_select_admin ON public.stripe_connection;
CREATE POLICY stripe_connection_select_admin ON public.stripe_connection
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));
-- Deliberately no INSERT/UPDATE/DELETE policy: service_role bypasses RLS.

REVOKE ALL ON TABLE public.stripe_connection FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.stripe_connection TO authenticated;
GRANT ALL ON TABLE public.stripe_connection TO service_role;

-- The row always exists (disconnected), so that edge functions can UPDATE instead of creating it.
INSERT INTO public.stripe_connection (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- payments.stripe_account_id: NULL = own keys. Set only by the checkout functions (service_role)
-- when the payment row is created. Users have no INSERT/UPDATE policy on payments (only SELECT on own
-- rows); admin has "Admin full access payments" but never sets the column from the UI.
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS stripe_account_id text
  CONSTRAINT payments_stripe_account_id_check CHECK (stripe_account_id ~ '^acct_[A-Za-z0-9]+$');

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261207100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
