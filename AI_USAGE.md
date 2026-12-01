# AI use in DentalFlow

| AI tool | Where it helped | What was checked or changed |
| --- | --- | --- |
| OpenAI Codex | Assisted with the Next.js integration, database and booking logic, and prepared the BIS submission from the repository and earlier project notes. | The report evidence was cross-checked against GitHub history and schema. The synthetic fixture was applied twice to a disposable PostgreSQL database. The local demonstration used the real dashboard and agent sandbox. |
| Anthropic Claude Code | Assisted with dashboard and mobile UI work, project analysis and reviews, and test scenarios for the agent. | The project work log records integration review in Codex and test coverage for the calendar, reminders and agent. The BIS report cites automated and browser checks run for the current submission. |

DentalFlow also uses a configured language model at runtime to compose patient replies. The agent obtains services, prices and availability from clinic-scoped server tools. Booking and access rules run in server code. The BIS local demo runs through the fallback with external keys left empty.
