-- Dashboard-V22 Excel import migration
-- Run this once in Supabase SQL Editor after the original schema.sql.

alter table public.production_entries
  add column if not exists till_date numeric(12,2) not null default 0,
  add column if not exists per_hr numeric(10,2) not null default 0;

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

alter table public.employee_aliases enable row level security;
alter table public.employee_overtime_entries enable row level security;

drop policy if exists "Department manages own employee aliases" on public.employee_aliases;
create policy "Department manages own employee aliases" on public.employee_aliases
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

drop policy if exists "Department manages own employee OT" on public.employee_overtime_entries;
create policy "Department manages own employee OT" on public.employee_overtime_entries
for all to authenticated using (department_id = auth.uid()) with check (department_id = auth.uid());

create index if not exists employee_aliases_department_idx on public.employee_aliases(department_id);
create index if not exists employee_ot_department_date_idx on public.employee_overtime_entries(department_id, work_date desc);
create index if not exists employee_ot_employee_date_idx on public.employee_overtime_entries(employee_id, work_date desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists employee_aliases_set_updated_at on public.employee_aliases;
create trigger employee_aliases_set_updated_at before update on public.employee_aliases
for each row execute function public.set_updated_at();

drop trigger if exists employee_overtime_set_updated_at on public.employee_overtime_entries;
create trigger employee_overtime_set_updated_at before update on public.employee_overtime_entries
for each row execute function public.set_updated_at();
