# DentalFlow project analysis

## Problem and users

Small dental clinics receive repeated questions about services, prices and available times. A patient may have to wait for staff to answer, and a receptionist must reconcile schedules, cancellations and messages across tools. DentalFlow gives patients a booking conversation and gives clinic staff a shared calendar, patient directory and inbox.

## Aim

Reduce routine reception work by giving patients a way to find and confirm dental appointments in WhatsApp while preserving staff control of the schedule and exceptions.

## Objectives

1. Answer service and price questions from the current clinic catalogue in Russian and Kazakh.
2. Offer times compatible with the selected service, staff availability and existing appointments.
3. Save a booking after explicit confirmation and let the patient reschedule or cancel in chat.
4. Let an authenticated administrator search patient records and manage appointments, staff, services and conversations.
5. Keep each clinic's data separate and allow a local demo with fictional data and no external keys.

## Competitor analysis

| Competitor | What it does well | Limitation for this use case | DentalFlow approach |
| --- | --- | --- | --- |
| YCLIENTS | Online booking, client records, staff schedules and reminders | Its documented WhatsApp conversation view requires an integrated messaging bot | A bilingual dental reception agent checks the clinic catalogue and available times within the chat workflow |
| Dentally | Dental practice calendar, portal bookings and automated recalls | The documented recall booking flow moves patients into Dentally Portal | The patient can ask questions and choose and confirm a time in the same chat |

Sources [YCLIENTS features](https://www.yclients.ru/), [YCLIENTS messenger integration](https://support.yclients.ru/631), [Dentally recall booking](https://help.dentally.com/en/articles/6791631-how-to-use-online-booking-for-recall-appointments).

## SWOT

| Strengths | Weaknesses |
| --- | --- |
| Bilingual replies, confirmed bookings based on a live schedule, staff takeover and clinic-scoped data | The dashboard is primarily Russian. Live messaging depends on Meta setup. Patient search currently loads the clinic's records before filtering. |

| Opportunities | Threats |
| --- | --- |
| Trial the workflow with more clinics, localize the dashboard, and measure receptionist time saved and booking completion | Messaging policy and price changes, provider outages, and exposure of patient information if tenant access is mishandled |

## Use case diagram

![DentalFlow use cases](use-cases.svg)

The patient asks about services, checks availability, confirms, reschedules or cancels. A clinic administrator maintains the schedule, searches patient records and takes over conversations. A platform operator provisions clinics.

## Entity relationship diagram

![DentalFlow entity relationship diagram](er-diagram.svg)

This diagram shows eight tables from the [PostgreSQL schema](../../database/schema.sql). The compound foreign keys keep staff and service references within the same clinic. The appointment stores its own patient name and phone. The application associates appointments with the patient directory by normalized phone within the clinic.

## Architecture

![DentalFlow architecture](architecture.svg)

- Next.js and React serve the staff dashboard and server routes.
- PostgreSQL stores clinic data and enforces booking integrity.
- The Meta WhatsApp Cloud API connects patients to the message workflow. Vercel Queues runs background message handling and reminders.
- The agent uses the AI SDK when configured and deterministic server logic in the local demo. Booking rules apply on the server.

## Test and demo

Use the repository [BIS quick start](../../README.md#bis-demo-quick-start) and [fictional demo data](../../seed/). Verify the features in [the demo steps](demo.md).
