import { dentalRepository } from "@/lib/data/repository";
import { sendWhatsAppTemplate } from "@/lib/whatsapp/meta";

export async function findDueAppointmentReminders(clinicId: string, now = new Date()) {
  const settings = await dentalRepository.getAgentSettings(clinicId);
  if (!settings.remindersEnabled) return [];
  const latestStart = now.getTime() + settings.reminderLeadHours * 60 * 60_000;
  return (await dentalRepository.listAppointments(clinicId))
    .filter(
      (item) =>
        item.status === "confirmed" &&
        !item.reminderSentAt &&
        new Date(item.startsAt).getTime() > now.getTime() &&
        new Date(item.startsAt).getTime() <= latestStart,
    );
}

export async function sendDueAppointmentReminders(clinicId: string, now = new Date()) {
  const clinic = await dentalRepository.getClinic(clinicId);
  const due = await findDueAppointmentReminders(clinicId, now);
  const results = [];

  for (const appointment of due) {
    const startsAt = new Date(appointment.startsAt);
    const dateTime = new Intl.DateTimeFormat("ru-RU", {
      timeZone: clinic.timezone,
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    }).format(startsAt);
    const delivery = await sendWhatsAppTemplate({
      to: appointment.patientPhone,
      phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? "",
      templateName: process.env.WHATSAPP_REMINDER_TEMPLATE_NAME ?? "appointment_reminder_ru",
      languageCode: process.env.WHATSAPP_REMINDER_LANGUAGE ?? "ru",
      bodyParameters: [appointment.patientName, clinic.name, dateTime],
    });
    if (delivery.sent) {
      await dentalRepository.markReminderSent(clinicId, appointment.id, now.toISOString());
    }
    results.push({ appointmentId: appointment.id, ...delivery });
  }
  return results;
}
