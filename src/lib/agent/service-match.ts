/**
 * Какая услуга имеется в виду.
 *
 * Правило одно на всё приложение: и детерминированный режим, и инструмент
 * find_service у модели ищут услугу здесь. Раньше сопоставление было написано
 * дважды и по-разному, а расходились они как раз на живых клиниках — с их
 * собственными названиями и синонимами, которых нет в демо-данных.
 *
 * Два правила, которых не хватало:
 *
 * 1. Синоним вроде «зуб» не опознаёт услугу. Он есть в любой жалобе, и с ним
 *    «зуб болит» попадало в ту услугу, что просто стояла в каталоге первой, —
 *    пациенту с болью предлагали брекеты за 120 000.
 * 2. Из нескольких совпадений выигрывает самое длинное: «удалить зуб» точнее,
 *    чем «удаление».
 */
import { foldKazakhText } from "@/lib/agent/language";
import { normalizePatientMessage } from "@/lib/agent/message-normalizer";
import type { DentalService } from "@/lib/domain-types";

/**
 * Слова, которыми пациент называет место, а не услугу. Синоним из этого списка
 * услугу не опознаёт: он встречается в любом обращении.
 */
const ANATOMY_WORDS = new Set([
  "зуб", "зуба", "зубу", "зубе", "зубы", "зубов", "зубам", "зубик", "зубки",
  "рот", "рта", "во рту", "десна", "десны", "десну", "деснах", "челюсть",
  "тис", "тиси", "тисим", "тистер", "ауыз", "жак", "кызыл иек",
]);

/** Услуга-осмотр: то, на что записывают, когда диагноза ещё нет. */
const CONSULTATION_PATTERN =
  /(?:консультац|осмотр|диагностик|первичн|прием врача|приём врача|кенес|тексер|карау)/u;

function aliasKeys(service: DentalService): string[] {
  return [service.name, ...service.aliases]
    .map((alias) => foldKazakhText(alias).trim())
    .filter((alias) => alias.length >= 3 && !ANATOMY_WORDS.has(alias));
}

/**
 * Совпадение считается от начала слова, но окончание может быть любым: пациент
 * пишет «кариеса» и «пломбы», а в каталоге стоят «кариес» и «пломба».
 */
function mentions(text: string, alias: string): boolean {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?:^|\\P{L})${escaped}`, "u").test(text);
}

export function matchServiceByText(
  message: string,
  services: DentalService[],
): DentalService | undefined {
  const vocabulary = services.flatMap((service) => [service.name, ...service.aliases]);
  const normalized = normalizePatientMessage(message, vocabulary).canonical;

  let best: DentalService | undefined;
  let bestLength = 0;
  for (const service of services) {
    for (const alias of aliasKeys(service)) {
      if (alias.length <= bestLength || !mentions(normalized, alias)) continue;
      best = service;
      bestLength = alias.length;
    }
  }
  return best;
}

/**
 * Услуга «на осмотр», если клиника её завела.
 *
 * Возвращает `undefined`, когда такой услуги нет, и это важнее, чем кажется:
 * подставлять вместо неё первую попавшуюся услугу нельзя — лучше спросить у
 * пациента, чем записать его на лечение, о котором он не просил.
 */
export function findConsultationService(
  services: DentalService[],
): DentalService | undefined {
  const active = services.filter((service) => service.isActive);
  return active.find((service) =>
    [service.name, ...service.aliases].some((alias) =>
      CONSULTATION_PATTERN.test(foldKazakhText(alias)),
    ),
  );
}
