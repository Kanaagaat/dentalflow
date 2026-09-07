import type { AgentSettings } from "@/lib/domain-types";

export type AgentMode = AgentSettings["mode"];

export function getConfiguredAgentMode(): AgentMode | null {
  const value = process.env.AGENT_DEFAULT_MODE?.trim().toLowerCase();
  return value === "automatic" || value === "draft" || value === "paused"
    ? value
    : null;
}
