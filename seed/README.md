# BIS demo data

Create a fresh PostgreSQL 16+ database named `dentalflow_bis_demo` and set its connection URL as `DATABASE_URL` in the ignored `.env.local` file. Keep the Meta and AI credentials empty for the local demo.

From the repository root, run the following commands with your local PostgreSQL role. The third command prompts for a password you choose.

```sh
npm run db:migrate
psql -d dentalflow_bis_demo -f seed/bis-demo.sql
npm run admin:create
```

The fixture adds two staff members, three services, two fictional patients with non-deliverable demo phone numbers, and one sample appointment on the next weekday. Run it again on the same demo database to keep the existing fixture rows. Create a fresh database when you need a new sample appointment date. Use the administrator account you created to see the fixtures through the normal UI.
