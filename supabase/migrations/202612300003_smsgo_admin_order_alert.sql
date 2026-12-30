-- Extend the existing idempotent SMS log to include admin new-order alerts.
ALTER TABLE public.order_sms_notifications
  DROP CONSTRAINT IF EXISTS order_sms_notifications_notification_type_check;

ALTER TABLE public.order_sms_notifications
  ADD CONSTRAINT order_sms_notifications_notification_type_check
  CHECK (notification_type IN ('customer_order_confirmation', 'admin_new_order_alert'));
