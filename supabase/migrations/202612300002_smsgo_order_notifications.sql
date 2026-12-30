-- Idempotent SMS notification attempts for customer order confirmations.
-- SMS delivery is best-effort and never participates in order creation.

CREATE TABLE IF NOT EXISTS public.order_sms_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  notification_type text NOT NULL CHECK (notification_type IN ('customer_order_confirmation')),
  recipient text NOT NULL CHECK (recipient ~ '^947[0-9]{8}$'),
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  provider_message_id text,
  provider_server_ref text,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (order_id, notification_type)
);

CREATE INDEX IF NOT EXISTS order_sms_notifications_created_idx
  ON public.order_sms_notifications (created_at DESC);

ALTER TABLE public.order_sms_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_sms_notifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.order_sms_notifications TO service_role;
