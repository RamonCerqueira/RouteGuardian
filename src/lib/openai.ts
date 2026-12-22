import {
  askAI,
  performDeepRouteAuditWithAI as performUnifiedAudit,
  type ChatMessage,
  type RouteTelemetryData,
  type RouteAuditAIResult,
} from '@/lib/ai';

export type { ChatMessage, RouteTelemetryData, RouteAuditAIResult };

/**
 * Backwards-compatible wrapper that now routes through the unified AI engine
 * (Lumi 4B via Ollama first, with OpenAI fallback if offline).
 */
export async function askChatGPT(
  messages: ChatMessage[],
  options?: { model?: string; temperature?: number; maxTokens?: number }
): Promise<string | null> {
  const res = await askAI(messages, {
    temperature: options?.temperature,
    maxTokens: options?.maxTokens,
  });
  return res?.content ?? null;
}

export async function performDeepRouteAuditWithAI(
  telemetry: RouteTelemetryData
): Promise<RouteAuditAIResult> {
  return performUnifiedAudit(telemetry);
}
