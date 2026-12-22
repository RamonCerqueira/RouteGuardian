import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAccessToken } from '@/lib/jwt';
import { askAI, type ChatMessage } from '@/lib/ai';

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get('accessToken')?.value;
    const auth = token ? verifyAccessToken(token) : null;
    if (!auth) {
      return NextResponse.json({ success: false, message: 'Não autorizado.' }, { status: 401 });
    }

    const body = await req.json();
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = Array.isArray(body?.history)
      ? body.history.slice(-6)
      : [];

    if (!message) {
      return NextResponse.json({ success: false, message: 'Mensagem obrigatória.' }, { status: 400 });
    }

    // Load live operational snapshot for this tenant so Lumi 4B answers with REAL numbers
    const [routes, deliveries, vehicles, drivers] = await Promise.all([
      prisma.route.findMany({
        where: { tenantId: auth.tenantId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: {
          driver: { select: { name: true } },
          vehicle: { select: { model: true, plate: true, consumption: true } },
          deliveries: { select: { status: true, isInsideGeofence: true } },
        },
      }),
      prisma.delivery.findMany({
        where: { tenantId: auth.tenantId },
        select: {
          status: true,
          isInsideGeofence: true,
          distanceFromClient: true,
          ratingInt: true,
        },
        take: 200,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.vehicle.findMany({
        where: { tenantId: auth.tenantId },
        select: { model: true, plate: true, consumption: true },
        take: 20,
      }),
      prisma.user.findMany({
        where: { tenantId: auth.tenantId, role: 'DRIVER', status: 'ACTIVE' },
        select: { name: true },
        take: 30,
      }),
    ]);

    const totalDel = deliveries.length;
    const delivered = deliveries.filter((d) => d.status === 'DELIVERED').length;
    const failed = deliveries.filter((d) => d.status === 'FAILED').length;
    const pending = deliveries.filter((d) => d.status === 'PENDING').length;
    const outOfGeofence = deliveries.filter((d) => d.isInsideGeofence === false).length;
    const ratings = deliveries.map((d) => d.ratingInt).filter((r): r is number => typeof r === 'number');
    const avgRating = ratings.length > 0 ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2) : 'Sem avaliações';

    const routeLines = routes
      .map((r) => {
        const ok = r.deliveries.filter((d) => d.status === 'DELIVERED').length;
        const fail = r.deliveries.filter((d) => d.status === 'FAILED').length;
        const geoBad = r.deliveries.filter((d) => d.isInsideGeofence === false).length;
        return `- ${r.name} [${r.status}] | Motorista: ${r.driver.name} | Veículo: ${r.vehicle.model} (${r.vehicle.plate}, ${r.vehicle.consumption} km/L) | Distância: ${r.plannedDistance.toFixed(1)} km | Entregas: ${ok}/${r.deliveries.length} OK, ${fail} falhas, ${geoBad} fora da geofence`;
      })
      .join('\n');

    const vehicleLines = vehicles
      .map((v) => `${v.model} (${v.plate}: ${v.consumption} km/L)`)
      .join(', ');

    const systemPrompt = `Você é o **Lumi 4B**, copiloto de inteligência artificial de logística do **RouteGuardian**.
Responda SEMPRE em português do Brasil, de forma objetiva, prática e direta (máximo 3 parágrafos curtos ou lista com bullets).
Use os DADOS REAIS abaixo para embasar suas respostas. Não invente números.

RESUMO OPERACIONAL ATUAL DA EMPRESA:
- Motoristas ativos: ${drivers.length} (${drivers.map((d) => d.name).join(', ') || 'nenhum'})
- Veículos: ${vehicleLines || 'nenhum cadastrado'}
- Entregas recentes analisadas: ${totalDel} total | ${delivered} entregues | ${pending} pendentes | ${failed} falhas
- Entregas fora da geofence (alerta de auditoria): ${outOfGeofence}
- Nota média de avaliação dos clientes: ${avgRating}

ÚLTIMAS ROTAS (${routes.length}):
${routeLines || 'Nenhuma rota cadastrada ainda.'}`;

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...history
        .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
        .map((h) => ({ role: h.role, content: h.content.slice(0, 1000) })),
      { role: 'user', content: message.slice(0, 1500) },
    ];

    const aiRes = await askAI(messages, {
      temperature: 0.35,
      maxTokens: 700,
      timeoutMs: 45000,
    });

    if (!aiRes) {
      return NextResponse.json(
        {
          success: false,
          message: 'Lumi 4B está offline no momento. Verifique se o Ollama está rodando em http://127.0.0.1:11434.',
        },
        { status: 503 }
      );
    }

    return NextResponse.json({
      success: true,
      reply: aiRes.content,
      provider: aiRes.provider,
      model: aiRes.model,
    });
  } catch (error) {
    console.error('[AI Chat] Erro:', error);
    return NextResponse.json(
      { success: false, message: 'Erro interno ao consultar o Lumi 4B.' },
      { status: 500 }
    );
  }
}
