-- Stars Bay ticketing, step 3 of 4: remove affiliation, add the types VIP and 嘉宾.
-- Safe to run again.
--
-- THIS IS PERMANENT: the affiliation values saved last year are deleted.
-- Names, types, phone numbers, notes and check-in records are kept.
-- The older types (群友, 家属, 特邀嘉宾, 朋友) stay because last year's rows use them.

do $$
declare t regtype; old_types regtype[];
begin
  select array_agg(distinct atttypid::regtype) into old_types from pg_attribute
   where (attrelid = 'public.participants'::regclass and attname = 'affiliation')
      or (attrelid = 'public.event_participants'::regclass and attname = 'participant_affiliation');
  alter table public.participants drop column if exists affiliation;
  alter table public.event_participants drop column if exists participant_affiliation;
  -- Remove the list of choices too, unless another table still uses it.
  foreach t in array coalesce(old_types, '{}') loop
    if exists (select 1 from pg_type where oid = t and typtype = 'e')
       and not exists (select 1 from pg_attribute where atttypid = t and not attisdropped) then
      execute format('drop type %s', t);
    end if;
  end loop;

  for t in select distinct atttypid::regtype from pg_attribute
            where attrelid in ('public.participants'::regclass, 'public.event_participants'::regclass) and attname = 'participant_type' loop
    execute format('alter type %s add value if not exists %L', t, '嘉宾');
    execute format('alter type %s add value if not exists %L', t, 'VIP');
  end loop;

  drop function if exists public.guest_options();
  notify pgrst, 'reload schema';
end $$;

-- Check: affiliation_columns_left should be 0, and types should include 嘉宾 and VIP.
select (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name in ('participants', 'event_participants')
           and column_name like '%affiliation%') as affiliation_columns_left,
       (select string_agg(e.enumlabel, ', ' order by e.enumsortorder)
          from pg_attribute a join pg_enum e on e.enumtypid = a.atttypid
         where a.attrelid = 'public.event_participants'::regclass and a.attname = 'participant_type') as types;
