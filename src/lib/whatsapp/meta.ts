import { createHmac, timingSafeEqual } from "node:crypto";

interface MetaTextMessage {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body?: string };
}

interface MetaWebhookPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: MetaTextMessage[];
      };
    }>;
  }>;
}

export interface IncomingWhatsAppMessage {
  externalId: string;
  from: string;
  patientName: string;
  body: string;
  phoneNumberId: string;
}

export function verifyMetaSignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  if (!signature?.startsWith("sha256=")) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return (
    providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer)
  );
}

export function extractTextMessages(rawPayload: unknown): IncomingWhatsAppMessage[] {
  if (!rawPayload || typeof rawPayload !== "object") return [];
  const payload = rawPayload as MetaWebhookPayload;
  const result: IncomingWhatsAppMessage[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const name = value?.contacts?.[0]?.profile?.name ?? "Пациент WhatsApp";
      const phoneNumberId = value?.metadata?.phone_number_id ?? "";
      for (const message of value?.messages ?? []) {
        const body = message.text?.body?.trim();
        if (message.type !== "text" || !body) continue;
        result.push({
          externalId: message.id,
          from: message.from,
          patientName: name,
          body,
          phoneNumberId,
        });
      }
    }
  }
  return result;
}

export async function sendWhatsAppText(to: string, body: string, phoneNumberId: string) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION;
  if (!token || !graphVersion || !phoneNumberId) {
    return { sent: false, reason: "WhatsApp credentials are not configured" };
  }
  const response = await fetch(
    `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body },
      }),
    },
  );
  if (!response.ok) {
    return { sent: false, reason: `WhatsApp API returned ${response.status}` };
  }
  return { sent: true };
}

export async function sendWhatsAppTemplate(input: {
  to: string;
  phoneNumberId: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
}) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION;
  if (!token || !graphVersion || !input.phoneNumberId || !input.templateName) {
    return { sent: false, reason: "WhatsApp template credentials are not configured" };
  }
  if (input.to.includes("*") || input.to.replace(/\D/g, "").length < 10) {
    return { sent: false, reason: "Patient phone is masked or invalid" };
  }
  const response = await fetch(
    `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(input.phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: input.to.replace(/\D/g, ""),
        type: "template",
        template: {
          name: input.templateName,
          language: { code: input.languageCode },
          components: [
            {
              type: "body",
              parameters: input.bodyParameters.map((text) => ({ type: "text", text })),
            },
          ],
        },
      }),
    },
  );
  if (!response.ok) {
    return { sent: false, reason: `WhatsApp API returned ${response.status}` };
  }
  return { sent: true };
}
