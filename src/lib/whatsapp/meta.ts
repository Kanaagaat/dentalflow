import { createHmac, timingSafeEqual } from "node:crypto";
import { getConfiguredAgentMode } from "@/lib/agent/agent-mode";
import type { AgentSettings } from "@/lib/domain-types";

type AgentMode = AgentSettings["mode"];

export interface WhatsAppRuntimeStatus {
  configured: boolean;
  mode: AgentMode;
  credentials: {
    accessToken: boolean;
    appSecret: boolean;
    graphVersion: boolean;
    phoneNumberId: boolean;
    verifyToken: boolean;
  };
}

export function getWhatsAppRuntimeStatus(
  repositoryMode: AgentMode,
): WhatsAppRuntimeStatus {
  const credentials = {
    accessToken: Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim()),
    appSecret: Boolean(process.env.WHATSAPP_APP_SECRET?.trim()),
    graphVersion: Boolean(process.env.WHATSAPP_GRAPH_VERSION?.trim()),
    phoneNumberId: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()),
    verifyToken: Boolean(process.env.WHATSAPP_VERIFY_TOKEN?.trim()),
  };
  return {
    configured: Object.values(credentials).every(Boolean),
    mode: getEffectiveWhatsAppMode(repositoryMode),
    credentials,
  };
}

export function shouldDeliverWhatsAppReply(
  mode: AgentMode,
  alreadyDelivered = false,
): boolean {
  return mode === "automatic" && !alreadyDelivered;
}

/**
 * draft/paused in Vercel is a global safety cap. automatic only initializes a
 * process; it never overrides a pause already present in the repository.
 */
export function getEffectiveWhatsAppMode(repositoryMode: AgentMode): AgentMode {
  const configured = getConfiguredAgentMode();
  return configured === "draft" || configured === "paused"
    ? configured
    : repositoryMode;
}

export type WhatsAppDeliveryResult =
  | { sent: true }
  | {
      sent: false;
      reason: string;
      status?: number | null;
      metaCode?: number | null;
      metaSubcode?: number | null;
    };

export function isRetryableWhatsAppFailure(
  delivery: WhatsAppDeliveryResult,
): boolean {
  if (delivery.sent) return false;
  return (
    delivery.status === null ||
    delivery.status === 429 ||
    (typeof delivery.status === "number" && delivery.status >= 500)
  );
}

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

async function whatsappApiFailure(response: Response): Promise<WhatsAppDeliveryResult> {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: number; error_subcode?: number };
  } | null;
  return {
    sent: false as const,
    reason: `WhatsApp API returned ${response.status}`,
    status: response.status,
    metaCode: payload?.error?.code ?? null,
    metaSubcode: payload?.error?.error_subcode ?? null,
  };
}

async function postWhatsAppMessage(
  phoneNumberId: string,
  payload: unknown,
): Promise<WhatsAppDeliveryResult> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const graphVersion = process.env.WHATSAPP_GRAPH_VERSION;
  if (!token || !graphVersion || !phoneNumberId) {
    return { sent: false as const, reason: "WhatsApp credentials are not configured" };
  }

  let response: Response;
  try {
    response = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(graphVersion)}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (error) {
    return {
      sent: false as const,
      reason:
        error instanceof DOMException && error.name === "TimeoutError"
          ? "WhatsApp API timeout"
          : "WhatsApp API network error",
      status: null,
      metaCode: null,
      metaSubcode: null,
    };
  }

  return response.ok ? { sent: true as const } : whatsappApiFailure(response);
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
  return postWhatsAppMessage(phoneNumberId, {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "text",
    text: { preview_url: false, body },
  });
}

export async function sendWhatsAppTemplate(input: {
  to: string;
  phoneNumberId: string;
  templateName: string;
  languageCode: string;
  bodyParameters: string[];
}) {
  if (!input.phoneNumberId || !input.templateName) {
    return { sent: false, reason: "WhatsApp template credentials are not configured" };
  }
  if (input.to.includes("*") || input.to.replace(/\D/g, "").length < 10) {
    return { sent: false, reason: "Patient phone is masked or invalid" };
  }
  return postWhatsAppMessage(input.phoneNumberId, {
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
  });
}
