-- Stars Bay ticketing, step 1 of 4: groups, seating and permissions.
-- Paste the whole file into Supabase > SQL Editor and click Run.
-- Safe to run more than once. It keeps all existing guests and events, and it
-- does not touch the other tables in this project (posts, personas, ai_runs...).

begin;

-- 1. New seating fields -----------------------------------------------------
alter table public.event_participants
  add column if not exists invited_by    text,
  add column if not exists seating_group text,
  add column if not exists seat_label    text,
  add column if not exists seated_at     timestamptz,
  add column if not exists seated_by     uuid references auth.users(id) on delete set null;

-- Stop the same person being added twice to one event.
do $$
begin
  if exists (select 1 from public.event_participants
             group by event_id, participant_id having count(*) > 1) then
    raise notice 'Some people are already listed twice in one event, so the duplicate guard was skipped.';
  else
    create unique index if not exists event_participants_one_per_event
      on public.event_participants (event_id, participant_id);
  end if;
end $$;

-- 2. Who may use the site ---------------------------------------------------
-- Before this, any signed-in account could read guests and add them.
create table if not exists public.event_staff (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role    text not null check (role in ('admin', 'staff'))
);
alter table public.event_staff enable row level security;
revoke all on public.event_staff from public, anon, authenticated;

create or replace function public.my_event_role()
returns text language sql stable security definer set search_path = ''
as $$ select role from public.event_staff where user_id = auth.uid() $$;

create or replace function public.is_event_staff()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.event_staff where user_id = auth.uid()) $$;

create or replace function public.is_event_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.event_staff where user_id = auth.uid() and role = 'admin') $$;

-- 3. Table rules: staff can look, only the admin can change guests ----------
drop policy if exists events_select_active_authenticated on public.events;
drop policy if exists events_select_staff on public.events;
create policy events_select_staff on public.events
  for select to authenticated using (is_active and public.is_event_staff());

-- participants holds phone numbers and notes, so only the admin reads it.
drop policy if exists participants_select_active_authenticated on public.participants;
drop policy if exists participants_admin_select on public.participants;
drop policy if exists participants_admin_insert on public.participants;
create policy participants_admin_select on public.participants
  for select to authenticated using (public.is_event_admin());
create policy participants_admin_insert on public.participants
  for insert to authenticated with check (public.is_event_admin());

drop policy if exists event_participants_select_active on public.event_participants;
drop policy if exists event_participants_insert_active on public.event_participants;
drop policy if exists event_participants_delete_none on public.event_participants;
drop policy if exists event_participants_select_staff on public.event_participants;
drop policy if exists event_participants_admin_insert on public.event_participants;
drop policy if exists event_participants_admin_update on public.event_participants;
drop policy if exists event_participants_admin_delete on public.event_participants;
create policy event_participants_select_staff on public.event_participants
  for select to authenticated using (
    public.is_event_staff()
    and exists (select 1 from public.events e where e.id = event_id and e.is_active));
create policy event_participants_admin_insert on public.event_participants
  for insert to authenticated with check (
    public.is_event_admin()
    and exists (select 1 from public.events e where e.id = event_id and e.is_active));
create policy event_participants_admin_update on public.event_participants
  for update to authenticated using (public.is_event_admin()) with check (public.is_event_admin());
create policy event_participants_admin_delete on public.event_participants
  for delete to authenticated using (public.is_event_admin());

grant select on public.events to authenticated;
grant select, insert on public.participants to authenticated;
grant select, insert, update, delete on public.event_participants to authenticated;

-- 4. Actions the door and seating staff can take ----------------------------
-- These replace check_in_participant and undo_check_in_participant, which
-- accepted any signed-in account.
drop function if exists public.check_in_participant(uuid);
drop function if exists public.undo_check_in_participant(uuid);

create or replace function public.check_in_guest(p_qr_token uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare g public.event_participants;
begin
  if not public.is_event_staff() then raise exception 'NOT_STAFF'; end if;
  select ep.* into g
    from public.event_participants ep
    join public.events e on e.id = ep.event_id
   where e.is_active and ep.qr_token = p_qr_token
     for update of ep;               -- two phones cannot both be "first"
  if not found then raise exception 'NOT_FOUND'; end if;
  if g.checked_in then
    return jsonb_build_object('already', true, 'checked_in_at', g.checked_in_at);
  end if;
  update public.event_participants
     set checked_in = true, checked_in_at = now(), checked_in_by = auth.uid(), updated_at = now()
   where id = g.id returning * into g;
  return jsonb_build_object('already', false, 'checked_in_at', g.checked_in_at);
end $$;

create or replace function public.undo_check_in_guest(p_qr_token uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_event_admin() then raise exception 'ADMIN_ONLY'; end if;  -- staff cannot undo
  update public.event_participants ep
     set checked_in = false, checked_in_at = null, checked_in_by = null,
         seated_at = null, seated_by = null, seat_label = null, updated_at = now()
    from public.events e
   where e.id = ep.event_id and e.is_active and ep.qr_token = p_qr_token;
  if not found then raise exception 'NOT_FOUND'; end if;
end $$;

create or replace function public.set_guest_seated(p_id uuid, p_seated boolean, p_seat text default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_event_staff() then raise exception 'NOT_STAFF'; end if;
  update public.event_participants ep
     set seated_at  = case when p_seated then now() end,
         seated_by  = case when p_seated then auth.uid() end,
         seat_label = case when p_seated then nullif(left(trim(p_seat), 40), '') end,
         updated_at = now()
    from public.events e
   where e.id = ep.event_id and e.is_active and ep.id = p_id
     and (ep.checked_in or not p_seated);
  if not found then raise exception 'NOT_CHECKED_IN'; end if;
end $$;

revoke execute on function
  public.my_event_role(), public.is_event_staff(), public.is_event_admin(),
  public.check_in_guest(uuid), public.undo_check_in_guest(uuid),
  public.set_guest_seated(uuid, boolean, text)
  from public, anon;
grant execute on function
  public.my_event_role(), public.is_event_staff(), public.is_event_admin(),
  public.check_in_guest(uuid), public.undo_check_in_guest(uuid),
  public.set_guest_seated(uuid, boolean, text)
  to authenticated;

-- 5. New web address --------------------------------------------------------
-- The address inside every QR code came from this function, which still had
-- the old repo name. If the repo is renamed again, change it here and re-run.
create or replace function public.set_qr_checkin_url()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.qr_checkin_url :=
    'https://ruitammyhuang.github.io/stars-bay-singing-club/checkin.html?t=' || new.qr_token::text;
  return new;
end $$;
-- Rebuild the saved addresses. The ticket codes themselves do not change.
update public.event_participants set qr_token = qr_token;

notify pgrst, 'reload schema';
commit;

-- Check: exactly one event should be listed here, and it should be the new one.
select title, start_date, start_time, end_time, location_name, location_address
  from public.events where is_active;
