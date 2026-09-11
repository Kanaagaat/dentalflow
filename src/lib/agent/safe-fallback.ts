import { listAvailableSlots } from "@/lib/booking/slots";
import { dentalRepository } from "@/lib/data/repository";
import type { AgentReply, DentalService } from "@/lib/domain-types";

const EMERGENCY_WORDS = [
  "сильная боль",
  "опух",
  "отек",
  "отёк",
  "кровотечение",
  "температура",
  "не могу дышать",
  "травма",
];
const HUMAN_WORDS = ["человек", "администратор", "оператор", "позвоните"];
const BOOKING_WORDS = ["запис", "свободн", "время", "когда можно", "прием", "приём"];
const PRICE_WORDS = ["цена", "стоимость", "сколько", "прайс"];

function normalize(value: string) {
  return value.toLocaleLowerCase("ru-RU").replace(/ё/g, "е").trim();
}

function matchService(message: string, services: DentalService[]): DentalService | undefined {
  const normalized = normalize(message);
  return services.find((service) =>
    [service.name, ...service.aliases].some((alias) => normalized.includes(normalize(alias))),
  );
}

export function formatPrice(service: DentalService): string {
  const money = new Intl.NumberFormat("ru-RU").format;
  if (service.priceType === "fixed" && service.priceFrom !== null) {
    return `${money(service.priceFrom)} ₸`;
  }
  if (service.priceType === "range" && service.priceFrom !== null && service.priceTo !== null) {
    return `от ${money(service.priceFrom)} до ${money(service.priceTo)} ₸`;
  }
  return "точная стоимость определяется после осмотра";
}

export function getSafetyReason(message: string): string | null {
  const normalized = normalize(message);
  if (EMERGENCY_WORDS.some((word) => normalized.includes(normalize(word)))) {
    return "Возможное срочное медицинское обращение";
  }
  if (HUMAN_WORDS.some((word) => normalized.includes(normalize(word)))) {
    return "Пациент попросил подключить человека";
  }
  return null;
}

export function createSafeFallbackReply(clinicId: string, message: string): AgentReply {
  const services = dentalRepository.listServices(clinicId);
  const settings = dentalRepository.getAgentSettings(clinicId);
  const normalized = normalize(message);
  const safetyReason = getSafetyReason(message);
  if (safetyReason) {
    return {
      text: settings.emergencyText,
      mode: "safe_fallback",
      intent: safetyReason,
      handoff: true,
    };
  }

  const service = matchService(message, services);
  if (service && !service.isActive) {
    const referral = service.referral;
    return {
      text: referral
        ? `Мы сейчас не оказываем услугу «${service.name}». Можем направить к специалисту: ${referral.specialistName}, ${referral.phone}.`
        : `Мы сейчас не оказываем услугу «${service.name}». Администратор подскажет возможные варианты.`,
      mode: "safe_fallback",
      intent: `Нет услуги: ${service.name}`,
      handoff: !referral,
    };
  }

  const asksBooking = BOOKING_WORDS.some((word) => normalized.includes(word));
  if (asksBooking) {
    const duration = service?.durationMinutes ?? 60;
    const slots = listAvailableSlots(clinicId, duration, 5);
    return {
      text: slots.length
        ? `Могу предложить свободное время:\n${slots.map((slot, index) => `${index + 1}. ${slot.label}`).join("\n")}\n\nНапишите номер подходящего варианта. Перед созданием записи я попрошу подтверждение.`
        : "Свободных интервалов на ближайшие дни не найдено. Передаю запрос администратору.",
      mode: "safe_fallback",
      intent: service ? `Запись: ${service.name}` : "Запись на приём",
      handoff: slots.length === 0,
      slots,
    };
  }

  if (service) {
    const price = formatPrice(service);
    const asksPrice = PRICE_WORDS.some((word) => normalized.includes(word));
    return {
      text: asksPrice
        ? `${service.name}: ${price}. ${service.description} Хотите подобрать свободное время?`
        : `Да, мы оказываем услугу «${service.name}». ${service.description} Стоимость: ${price}. Хотите подобрать время?`,
      mode: "safe_fallback",
      intent: service.name,
      handoff: false,
    };
  }

  if (PRICE_WORDS.some((word) => normalized.includes(word))) {
    const active = services.filter((item) => item.isActive);
    return {
      text: `Подскажите, какая услуга вас интересует. Сейчас доступны: ${active.map((item) => item.name).join(", ")}. Я назову только утверждённую стоимость.`,
      mode: "safe_fallback",
      intent: "Запрос цены без услуги",
      handoff: false,
    };
  }

  return {
    text: "Я могу помочь с услугами, ценами и свободным временем. Опишите, пожалуйста, что вас интересует. Если нужен человек, напишите «администратор».",
    mode: "safe_fallback",
    intent: "Неопределённый запрос",
    handoff: false,
  };
}
