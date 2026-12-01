# BIS demo walkthrough

1. Sign in with the local administrator you created. The dashboard shows the clinic overview, schedule, patients, services, staff and conversations.
2. Open **Пациенты**. Search `Алия` by name and `0902` by phone suffix. The seeded results distinguish the two searches.
3. Open **Проверка агента**. Ask `Сколько стоит чистка зубов?` and `Тіс тазалау бағасы қанша?`. Check that both replies quote the seeded price of 15,000 KZT and that the surrounding reply text follows the language of each question.
4. Ask for a consultation. Select a numbered time and confirm it. Ask to reschedule and check that the keyless agent passes the request to staff. Restart and repeat for a cancellation request. The sandbox keeps activity separate from the clinic schedule. The model-backed agent can use the appointment change tools.
5. Open **Расписание** and check the seeded appointment on the next weekday. Use **Услуги и цены** to inspect the matching catalogue and **Клиника** to see assigned staff.

The local demonstration uses fictional records, a disposable PostgreSQL database and the built-in deterministic agent. The live WhatsApp integration requires a separate Meta setup.

## Screenshots

- [Administrator overview](screenshots/admin-demo.png)
- [Patient search](screenshots/search-demo.png)
- [Russian and Kazakh price replies](screenshots/language-demo.png)
- [Confirmed sandbox appointment](screenshots/booking-demo.png)

## Checks

Verified with a local browser against the seeded PostgreSQL database. The app redirected unauthenticated dashboard visitors to login and the protected patient endpoint returned 401. Browser checks covered both patient search paths, both reply languages, booking confirmation, both change-request handoffs, the schedule and the service catalogue.

The standalone application suite passed 487 tests. A separate PostgreSQL 16 database passed all 16 repository tests. Type checking and a production build also passed.
