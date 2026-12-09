-- Prevent the configured Blake Global admin accounts from creating customer support tickets.
-- Existing customer ticket creation and admin ticket replies remain unchanged.
create or replace function public.create_support_ticket(
  p_subject text,
  p_category text,
  p_order_number text,
  p_priority text,
  p_message text
)
returns table (ticket_id uuid, ticket_number text, ticket_status text)
language plpgsql
security definer
set search_path = ''
as $create_ticket$
declare
  v_user_id uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_subject text := trim(coalesce(p_subject, ''));
  v_message text := trim(coalesce(p_message, ''));
  v_priority text := lower(trim(coalesce(p_priority, 'medium')));
  v_ticket_id uuid;
  v_ticket_number text;
begin
  if v_user_id is null or v_email = '' then
    raise exception 'Please sign in with Google before opening a support ticket';
  end if;
  if v_email in ('admin.blakegloballtd@gmail.com', 'vihangaimakula167@gmail.com') then
    raise exception 'Admin accounts cannot open support tickets';
  end if;
  if length(v_subject) = 0 or length(v_subject) > 180 then
    raise exception 'Subject must contain 1 to 180 characters';
  end if;
  if length(v_message) = 0 or length(v_message) > 5000 then
    raise exception 'Message must contain 1 to 5000 characters';
  end if;
  if v_priority not in ('low', 'medium', 'high') then
    raise exception 'Invalid ticket priority';
  end if;

  v_ticket_number := 'TKT-' || to_char(now(), 'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.support_tickets (
    ticket_number, user_id, user_email, subject, category,
    order_number, priority, status
  ) values (
    v_ticket_number, v_user_id, v_email, v_subject,
    coalesce(nullif(trim(p_category), ''), 'technical'),
    nullif(trim(coalesce(p_order_number, '')), ''),
    v_priority, 'open'
  ) returning id into v_ticket_id;

  insert into public.ticket_messages (
    ticket_id, sender_role, sender_email, message
  ) values (v_ticket_id, 'user', v_email, v_message);

  return query select v_ticket_id, v_ticket_number, 'open'::text;
end;
$create_ticket$;

revoke all on function public.create_support_ticket(text, text, text, text, text)
from public, anon;
grant execute on function public.create_support_ticket(text, text, text, text, text)
to authenticated;
