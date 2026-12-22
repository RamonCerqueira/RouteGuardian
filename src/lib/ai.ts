import OpenAI from 'openai';

/**
 * RouteGuardian Unified AI Service
 * Primary Engine: Lumi 4B (CEIA/UFG) running locally via Ollama
 * Optional Fallback: OpenAI (gpt-4o-mini) when Lumi 4B is offline
 */

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export type AIProviderUsed = 'lumi-4b' | 'openai' | 'fallback';

export interface AIResponse {
  content: string;
  provider: AIProviderUsed;
  model: string;
}

export interface AIStatus {
  online: boolean;
  provider: 'lumi-4b' | 'openai' | 'offline';
  model: string;
  baseUrl: string;
  lumiOnline: boolean;
  lumiModelInstalled: boolean;
  openaiFallbackAvailable: boolean;
}

export interface RouteTelemetryData {
  routeName: string;
  driverName: string;
  vehicleModel: string;
  vehicleConsumptionKmL: number;
  plannedDistanceKm: number;
  actualDistanceKm?: number;
  plannedTimeMinutes: number;
  actualTimeMinutes?: number;
  totalDeliveries: number;
  completedDeliveries: number;
  failedDeliveries: number;
  outOfGeofenceDeliveries: number;
  averageSpeedKmh?: number;
}

export interface RouteAuditAIResult {
  efficiencyScore: number; // 0 to 100
  riskLevel: 'BAIXO' | 'MEDIO' | 'ALTO' | 'CRITICO';
  estimatedFuelSavedLiters: number;
  costReductionPercentage: number;
  keyInsights: string[];
  executiveSummary: string;
  provider: AIProviderUsed;
  model: string;
}

const DEFAULT_LUMI_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_LUMI_MODEL = 'hf.co/HyperScale/lumi-4b-GGUF:Q4_K_M';

export function getLumiConfig() {
  return {
    provider: (process.env.AI_PROVIDER || 'lumi').toLowerCase(),
    baseUrl: (process.env.LUMI_BASE_URL || DEFAULT_LUMI_BASE_URL).replace(/\/+$/, ''),
    model: process.env.LUMI_MODEL || DEFAULT_LUMI_MODEL,
  };
}

function getOpenAIClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  return new OpenAI({ apiKey });
}

export async function getAIStatus(): Promise<AIStatus> {
  const { baseUrl, model } = getLumiConfig();
  const openaiFallbackAvailable = Boolean(process.env.OPENAI_API_KEY);
  let lumiOnline = false;
  let lumiModelInstalled = false;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${baseUrl}/api/tags`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timer);

    if (res.ok) {
      lumiOnline = true;
      const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      const models = data.models || [];
      lumiModelInstalled = models.some(
        (m) => m.name === model || m.model === model || (m.name && m.name.toLowerCase().includes('lumi'))
      );
    }
  } catch {
    lumiOnline = false;
  }

  return {
    online: (lumiOnline && lumiModelInstalled) || openaiFallbackAvailable,
    provider: lumiOnline && lumiModelInstalled ? 'lumi-4b' : openaiFallbackAvailable ? 'openai' : 'offline',
    model: lumiOnline && lumiModelInstalled ? model : openaiFallbackAvailable ? 'gpt-4o-mini' : 'none',
    baseUrl,
    lumiOnline,
    lumiModelInstalled,
    openaiFallbackAvailable,
  };
}

/**
 * Calls Lumi 4B directly via Ollama's native /api/chat endpoint.
 * Uses think: false for fast, clean Portuguese responses and reliable JSON audits.
 */
export async function askLumi(
  messages: ChatMessage[],
  options?: { model?: string; temperature?: number; maxTokens?: number; jsonMode?: boolean; timeoutMs?: number }
): Promise<AIResponse | null> {
  const config = getLumiConfig();
  const model = options?.model || config.model;
  const timeoutMs = options?.timeoutMs ?? 45000;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const payload: Record<string, unknown> = {
      model,
      messages,
      stream: false,
      think: false,
      options: {
        temperature: options?.temperature ?? 0.3,
        num_predict: options?.maxTokens ?? 900,
      },
    };

    if (options?.jsonMode) {
      payload.format = 'json';
    }

    const res = await fetch(`${config.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    clearTimeout(timer);

    if (!res.ok) {
      console.error(`[Lumi 4B] HTTP ${res.status}:`, await res.text().catch(() => ''));
      return null;
    }

    const data = (await res.json()) as { message?: { content?: string } };
    const raw = data.message?.content?.trim();
    if (!raw) return null;

    // Strip any accidental <think>...</think> blocks if model emits them
    const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (!cleaned) return null;

    return {
      content: cleaned,
      provider: 'lumi-4b',
      model,
    };
  } catch (err) {
    console.warn('[Lumi 4B] Indisponível ou timeout:', err instanceof Error ? err.message : err);
    return null;
  }
}

async function askOpenAIFallback(
  messages: ChatMessage[],
  options?: { model?: string; temperature?: number; maxTokens?: number; jsonMode?: boolean }
): Promise<AIResponse | null> {
  const openai = getOpenAIClient();
  if (!openai) return null;

  const model = options?.model || 'gpt-4o-mini';
  try {
    const response = await openai.chat.completions.create({
      model,
      messages,
      temperature: options?.temperature ?? 0.3,
      max_tokens: options?.maxTokens ?? 1000,
      ...(options?.jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
    });

    const content = response.choices?.[0]?.message?.content?.trim();
    if (!content) return null;

    return { content, provider: 'openai', model };
  } catch (err) {
    console.error('[OpenAI Fallback] Erro:', err);
    return null;
  }
}

/**
 * Unified AI query: Lumi 4B first, optional OpenAI fallback if Lumi is offline.
 */
export async function askAI(
  messages: ChatMessage[],
  options?: { temperature?: number; maxTokens?: number; jsonMode?: boolean; timeoutMs?: number }
): Promise<AIResponse | null> {
  const { provider } = getLumiConfig();

  if (provider !== 'openai') {
    const lumiRes = await askLumi(messages, options);
    if (lumiRes) return lumiRes;
  }

  return askOpenAIFallback(messages, options);
}

/**
 * Advanced Route Audit & Telemetry AI Engine powered by Lumi 4B.
 */
export async function performDeepRouteAuditWithAI(
  telemetry: RouteTelemetryData
): Promise<RouteAuditAIResult> {
  const systemPrompt = `Você é o motor de inteligência artificial de logística avançada do RouteGuardian AI.
Analise a telemetria da rota e responda EXCLUSIVAMENTE em JSON válido em português do Brasil, sem markdown, com esta estrutura exata:
{
  "efficiencyScore": 85,
  "riskLevel": "BAIXO",
  "estimatedFuelSavedLiters": 4.2,
  "costReductionPercentage": 12.5,
  "keyInsights": ["insight 1", "insight 2", "insight 3"],
  "executiveSummary": "Resumo técnico objetivo de 1 a 2 parágrafos."
}
Valores permitidos para riskLevel: "BAIXO", "MEDIO", "ALTO", "CRITICO".`;

  const actualDistance = telemetry.actualDistanceKm ?? telemetry.plannedDistanceKm;
  const actualTime = telemetry.actualTimeMinutes ?? telemetry.plannedTimeMinutes;
  const distanceDeviationRatio =
    telemetry.plannedDistanceKm > 0
      ? (actualDistance / telemetry.plannedDistanceKm).toFixed(2)
      : '1.00';

  const userPrompt = `DADOS DE TELEMETRIA OPERACIONAL:
- Rota: ${telemetry.routeName}
- Condutor: ${telemetry.driverName}
- Veículo: ${telemetry.vehicleModel} (${telemetry.vehicleConsumptionKmL} km/L)
- Distância Planejada: ${telemetry.plannedDistanceKm.toFixed(1)} km | Executada: ${actualDistance.toFixed(1)} km (Razão: ${distanceDeviationRatio}x)
- Tempo Planejado: ${telemetry.plannedTimeMinutes} min | Executado: ${actualTime} min
- Entregas: ${telemetry.totalDeliveries} total | ${telemetry.completedDeliveries} concluídas | ${telemetry.failedDeliveries} falhas
- Fora da Geofence: ${telemetry.outOfGeofenceDeliveries}
${telemetry.averageSpeedKmh ? `- Velocidade Média: ${telemetry.averageSpeedKmh.toFixed(1)} km/h` : ''}

Retorne apenas o JSON da auditoria.`;

  const aiRes = await askAI(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { temperature: 0.2, maxTokens: 700, jsonMode: true, timeoutMs: 45000 }
  );

  if (!aiRes) {
    return getFallbackAudit(telemetry);
  }

  try {
    const cleanJsonText = aiRes.content.replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleanJsonText) as Partial<RouteAuditAIResult>;

    return {
      efficiencyScore:
        typeof parsed.efficiencyScore === 'number'
          ? Math.max(0, Math.min(100, Math.round(parsed.efficiencyScore)))
          : 80,
      riskLevel:
        parsed.riskLevel && ['BAIXO', 'MEDIO', 'ALTO', 'CRITICO'].includes(parsed.riskLevel)
          ? parsed.riskLevel
          : 'BAIXO',
      estimatedFuelSavedLiters:
        typeof parsed.estimatedFuelSavedLiters === 'number'
          ? Number(parsed.estimatedFuelSavedLiters.toFixed(1))
          : Number(((telemetry.plannedDistanceKm / Math.max(1, telemetry.vehicleConsumptionKmL)) * 0.12).toFixed(1)),
      costReductionPercentage:
        typeof parsed.costReductionPercentage === 'number'
          ? Number(parsed.costReductionPercentage.toFixed(1))
          : 12.0,
      keyInsights:
        Array.isArray(parsed.keyInsights) && parsed.keyInsights.length > 0
          ? parsed.keyInsights.slice(0, 5).map(String)
          : ['Telemetria analisada dentro dos padrões previstos.'],
      executiveSummary:
        typeof parsed.executiveSummary === 'string' && parsed.executiveSummary.trim()
          ? parsed.executiveSummary.trim()
          : 'Auditoria de rota concluída com sucesso.',
      provider: aiRes.provider,
      model: aiRes.model,
    };
  } catch (err) {
    console.error('[AI Audit] Erro ao interpretar JSON:', err);
    return getFallbackAudit(telemetry);
  }
}

function getFallbackAudit(t: RouteTelemetryData): RouteAuditAIResult {
  const hasGeofenceViolations = t.outOfGeofenceDeliveries > 0;
  const hasFailedDeliveries = t.failedDeliveries > 0;
  const distDev = (t.actualDistanceKm || t.plannedDistanceKm) - t.plannedDistanceKm;

  const score = Math.max(
    35,
    100 -
      (hasGeofenceViolations ? Math.min(35, t.outOfGeofenceDeliveries * 15) : 0) -
      (hasFailedDeliveries ? Math.min(30, t.failedDeliveries * 15) : 0) -
      (distDev > 5 ? 15 : 0)
  );

  return {
    efficiencyScore: score,
    riskLevel: score < 50 ? 'CRITICO' : score < 65 ? 'ALTO' : score < 80 ? 'MEDIO' : 'BAIXO',
    estimatedFuelSavedLiters: Number(
      ((t.plannedDistanceKm / Math.max(1, t.vehicleConsumptionKmL)) * 0.15).toFixed(1)
    ),
    costReductionPercentage: 15.0,
    keyInsights: [
      `Distância planejada: ${t.plannedDistanceKm.toFixed(1)} km (executada: ${(t.actualDistanceKm || t.plannedDistanceKm).toFixed(1)} km).`,
      t.outOfGeofenceDeliveries > 0
        ? `Atenção: ${t.outOfGeofenceDeliveries} entrega(s) concluída(s) fora do raio de geofence.`
        : 'Todas as entregas validadas dentro do raio de segurança de geofence.',
      `Taxa de sucesso nas entregas: ${((t.completedDeliveries / (t.totalDeliveries || 1)) * 100).toFixed(0)}%.`,
    ],
    executiveSummary: `A rota "${t.routeName}" conduzida por ${t.driverName} atingiu nota de eficiência ${score}/100. ${
      hasGeofenceViolations
        ? 'Foram identificadas divergências de geolocalização que requerem verificação de auditoria.'
        : 'A operação transcorreu conforme o planejamento de frota cadastrado.'
    }`,
    provider: 'fallback',
    model: 'deterministic-rules',
  };
}
