import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { createSafeFallbackReply } from "@/lib/agent/safe-fallback";
import {
  findConsultationService,
  matchServiceByText,
} from "@/lib/agent/service-match";
import { resetMemoryStore } from "@/lib/data/memory-repository";
import { PRIMARY_CLINIC_ID } from "@/lib/data/clinic";
import type { DentalService } from "@/lib/domain-types";
import { demoClinicData, installDemoClinic } from "./fixtures";

/**
 * Каталог живой клиники.
 *
 * Идентификаторы услуг там свои, а не демонстрационные, и первой в списке может
 * стоять любая услуга. На этом ломался подбор: «зуб болит» получал в ответ
 * брекеты за 120 000 — просто потому, что они лежали в каталоге первыми, а
 * запасной вариант искался по идентификатору из демо-данных.
 */

function service(patch: Partial<DentalService> & { id: string; name: string }): DentalService {
  return {
    clinicId: PRIMARY_CLINIC_ID,
    aliases: [],
    description: "",
    priceType: "fixed",
    priceFrom: 10_000,
    priceTo: 10_000,
    durationMinutes: 30,
    isActive: true,
    referral: null,
    ...patch,
  };
}

const BRACES = service({
  id: "svc_braces",
  name: "Брекеты",
  // Так владелец клиники и заполняет синонимы: своими словами, включая «зубы».
  aliases: ["брекет", "зубы", "исправить зубы"],
  priceType: "range",
  priceFrom: 20_000,
  priceTo: 120_000,
  durationMinutes: 60,
});

const CHECKUP = service({
  id: "svc_checkup",
  name: "Консультация стоматолога",
  aliases: ["осмотр", "консультация"],
  priceFrom: 5_000,
  priceTo: 5_000,
});

function installCatalog(services: DentalService[]) {
  resetMemoryStore({ ...demoClinicData(), services, appointments: [] });
}

beforeEach(() => {
  installDemoClinic();
  delete process.env.OPENAI_API_KEY;
  delete process.env.AI_GATEWAY_API_KEY;
  delete process.env.VERCEL_OIDC_TOKEN;
});

test("синоним «зубы» не опознаёт услугу", () => {
  assert.equal(matchServiceByText("зуб болит", [BRACES, CHECKUP]), undefined);
  assert.equal(matchServiceByText("хочу брекеты", [BRACES, CHECKUP])?.id, "svc_braces");
  assert.equal(matchServiceByText("нужен осмотр", [BRACES, CHECKUP])?.id, "svc_checkup");
});

test("осмотр находится по смыслу, а не по идентификатору из демо-данных", () => {
  assert.equal(findConsultationService([BRACES, CHECKUP])?.id, "svc_checkup");
  assert.equal(findConsultationService([BRACES]), undefined);
});

test("жалоба на боль ведёт на осмотр, а не на первую услугу каталога", async () => {
  installCatalog([BRACES, CHECKUP]);

  const reply = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "зуб болит");
  assert.equal(reply.intent, "Запись: Консультация стоматолога");
  assert.doesNotMatch(reply.text, /Брекеты|120\s000/);
  assert.ok(reply.slots?.length);
});

test("без услуги-осмотра агент спрашивает, а не выбирает за пациента", async () => {
  installCatalog([BRACES]);

  const reply = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "зуб болит");
  assert.equal(reply.intent, "Выбор услуги для записи");
  assert.match(reply.text, /напишите нужную услугу/i);
  assert.equal(reply.handoff, false);
  assert.equal(reply.slots, undefined);
});

test("названная услуга по-прежнему выигрывает у осмотра", async () => {
  installCatalog([BRACES, CHECKUP]);

  const reply = await createSafeFallbackReply(PRIMARY_CLINIC_ID, "хочу поставить брекеты");
  assert.equal(reply.intent, "Брекеты");
});
