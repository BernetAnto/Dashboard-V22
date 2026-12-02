-- Dashboard-V22: Supabase setup
-- Run this entire script in Supabase > SQL Editor > New query.

create extension if not exists pgcrypto;

create table if not exists public.employees (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references auth.users(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  status text not null check (status in ('present','absent')),
  check_in time,
  check_out time,
  total_hours numeric(7,2) not null default 0,
  overtime_hours numeric(7,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (department_id, employee_id, work_date)
);

create table if not exists public.production_entries (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references auth.users(id) on delete cascade,
  work_date date not null,
  orders_quantity integer not null default 0 check (orders_quantity >= 0),
  idc_quantity integer not null default 0 check (idc_quantity >= 0),
  rejection_quantity integer not null default 0 check (rejection_quantity >= 0),
  total_quantity integer not null default 0 check (total_quantity >= 0),
  percentage numeric(7,2) not null default 0 check (percentage >= 0 and percentage <= 100),
  till_date numeric(12,2) not null default 0,
  per_hr numeric(10,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (department_id, work_date)
);

create table if not exists public.employee_aliases (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references auth.users(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  alias text not null check (char_length(trim(alias)) > 0),
  normalized_alias text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (department_id, normalized_alias)
);

create table if not exists public.employee_overtime_entries (
  id uuid primary key default gen_random_uuid(),
  department_id uuid not null references auth.users(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_date date not null,
  overtime_hours numeric(7,2) not null default 0 check (overtime_hours >= 0),
  source_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (department_id, employee_id, work_date)
);

alter table public.employees enable row level security;
alter table public.attendance enable row level security;
alter table public.production_entries enable row level security;
alter table public.employee_aliases enable row level security;
alter table public.employee_overtime_entries enable row level security;

drop policy if exists "Department manages own employees" on public.employees;
create policy "Department manages own employees" on public.employees
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

drop policy if exists "Department manages own attendance" on public.attendance;
create policy "Department manages own attendance" on public.attendance
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

drop policy if exists "Department manages own production" on public.production_entries;
create policy "Department manages own production" on public.production_entries
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

drop policy if exists "Department manages own employee aliases" on public.employee_aliases;
create policy "Department manages own employee aliases" on public.employee_aliases
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

drop policy if exists "Department manages own employee OT" on public.employee_overtime_entries;
create policy "Department manages own employee OT" on public.employee_overtime_entries
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

create index if not exists employees_department_idx on public.employees(department_id);
create index if not exists attendance_department_date_idx on public.attendance(department_id, work_date);
create index if not exists production_department_date_idx on public.production_entries(department_id, work_date desc);
create index if not exists employee_aliases_department_idx on public.employee_aliases(department_id);
create index if not exists employee_ot_department_date_idx on public.employee_overtime_entries(department_id, work_date desc);

-- Enable realtime updates for shared devices. Safe to run more than once.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'employees') then
    alter publication supabase_realtime add table public.employees;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'attendance') then
    alter publication supabase_realtime add table public.attendance;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'production_entries') then
    alter publication supabase_realtime add table public.production_entries;
  end if;
end $$;

-- Keep last-saved timestamps current on every edit.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists employees_set_updated_at on public.employees;
create trigger employees_set_updated_at before update on public.employees
for each row execute function public.set_updated_at();

drop trigger if exists attendance_set_updated_at on public.attendance;
create trigger attendance_set_updated_at before update on public.attendance
for each row execute function public.set_updated_at();

drop trigger if exists production_entries_set_updated_at on public.production_entries;
create trigger production_entries_set_updated_at before update on public.production_entries
for each row execute function public.set_updated_at();

drop trigger if exists employee_aliases_set_updated_at on public.employee_aliases;
create trigger employee_aliases_set_updated_at before update on public.employee_aliases
for each row execute function public.set_updated_at();

drop trigger if exists employee_overtime_set_updated_at on public.employee_overtime_entries;
create trigger employee_overtime_set_updated_at before update on public.employee_overtime_entries
for each row execute function public.set_updated_at();
