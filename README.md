# TurfSheet

Task management for golf course maintenance crews. Superintendents build the day from jobs, equipment, and staff availability; crew members see their assignments on a phone.

Built for the way a maintenance shop actually runs: rotating schedules, skills, equipment that has to be available before a job can be assigned, and an irrigation system that fails on its own timetable.

## Modules

| Module | What it holds |
| --- | --- |
| Dashboard | The day at a glance: open jobs, crew, equipment status |
| Jobs | Custom and pre-defined maintenance tasks, assigned from rotation and skills |
| Equipment | Mowers and machines, with service state tracked against jobs |
| Staff | Crew records, availability, and rotating assignment rules |
| Irrigation | Course features, heads, and irrigation run records |
| Reports | Job, equipment, staff, and irrigation reporting, exportable to PDF |

Chemical and pesticide application tracking lives alongside jobs, with product records and application history.

## Stack

| Layer | Choice |
| --- | --- |
| Front end | React, Vite, Tailwind CSS, shadcn-style Radix components |
| Calendar | react-big-calendar |
| Documents | jsPDF with autotable for printable reports and handouts |
| Data | Supabase Postgres, schema `turfsheet`, row level security |

## Repository layout

```
turfsheet-app/     React application
supabase/          schema migrations and seed data
scripts/           import and reporting utilities
SiteExamples/      reference material from the course
```

## Run it locally

```bash
cd turfsheet-app
npm install
npm run dev
```

You need a Supabase project and its URL and anon key in the app's `.env`. Apply the schema from `supabase/migrations/` in order.

## Status

Built for a working golf course maintenance crew. `PRD.md` and `TurfSheet_Architecture.md` carry the product and architecture detail.
