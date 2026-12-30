-- SMSGo phone OTP verification for Blake Global checkout.
-- Profiles OTP columns were added separately and are expected to exist.

CREATE TABLE IF NOT EXISTS public.phone_otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  phone text NOT NULL CHECK (phone ~ '^947[0-9]{8}$'),
  reference_id text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 5),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS phone_otp_challenges_user_created_idx
  ON public.phone_otp_challenges (user_id, created_at DESC);

-- Keep enforcement disabled until the Edge Function and checkout UI are deployed.
CREATE TABLE IF NOT EXISTS public.phone_otp_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id = true),
  enabled boolean NOT NULL DEFAULT false
);
INSERT INTO public.phone_otp_settings (id, enabled)
VALUES (true, false)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.phone_otp_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.phone_otp_settings FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.phone_otp_settings TO service_role;

ALTER TABLE public.phone_otp_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.phone_otp_challenges FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.phone_otp_challenges TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_verified_phone_for_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_phone_verified boolean;
  v_verified_phone text;
  v_order_phone text;
  v_enforcement_enabled boolean;
BEGIN
  SELECT s.enabled INTO v_enforcement_enabled
  FROM public.phone_otp_settings AS s
  WHERE s.id = true;

  IF coalesce(v_enforcement_enabled, false) IS NOT TRUE THEN
    RETURN NEW;
  END IF;

  v_order_phone := regexp_replace(coalesce(NEW.phone, ''), '[^0-9]', '', 'g');

  SELECT p.phone_verified, p.verified_phone
    INTO v_phone_verified, v_verified_phone
  FROM public.profiles AS p
  WHERE p.id = NEW.user_id;

  IF coalesce(v_phone_verified, false) IS NOT TRUE
     OR coalesce(v_verified_phone, '') = ''
     OR v_order_phone <> v_verified_phone THEN
    RAISE EXCEPTION 'Please verify this mobile number before placing your order.';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS enforce_verified_phone_before_order ON public.orders;
CREATE TRIGGER enforce_verified_phone_before_order
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_verified_phone_for_order();

REVOKE ALL ON FUNCTION public.enforce_verified_phone_for_order() FROM PUBLIC, anon, authenticated;
