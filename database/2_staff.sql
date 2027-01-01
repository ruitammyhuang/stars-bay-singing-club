-- Stars Bay ticketing, step 2 of 4: who is the admin and who works the door.
-- First create each login in Supabase > Authentication > Users > Add user.
-- Then replace the emails below and click Run. Run it again to add more people.
-- No door staff yet? Delete the DOOR-LOGIN line and the comma before it.
--   admin = can add, change and remove guests, and undo a check-in (you)
--   staff = can view the list, check guests in, and seat them

do $$
declare
  people jsonb := '[
    {"email": "YOUR-LOGIN@example.com",  "role": "admin"},
    {"email": "DOOR-LOGIN@example.com",  "role": "staff"}
  ]';
  p record;
  uid uuid;
begin
  for p in select * from jsonb_to_recordset(people) as x(email text, role text) loop
    select id into uid from auth.users where lower(email) = lower(trim(p.email));
    if uid is null then
      raise exception 'No login found for %. Create it under Authentication > Users first.', p.email;
    end if;
    insert into public.event_staff (user_id, role) values (uid, p.role)
      on conflict (user_id) do update set role = excluded.role;
  end loop;
end $$;

-- Shows who has access now.
select u.email, s.role from public.event_staff s join auth.users u on u.id = s.user_id order by s.role, u.email;

-- To remove someone:
-- delete from public.event_staff where user_id = (select id from auth.users where email = 'THEIR-LOGIN@example.com');
