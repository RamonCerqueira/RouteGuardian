import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAccessToken } from '@/lib/jwt';
import { performDeepRouteAuditWithAI } from '@/lib/ai';

export async function POST(req: NextRequest) {
  try {
    const token = req.cookies.get('accessToken')?.value;
    const auth = token ? verifyAccessToken(token) : null;
    if (!auth) {
      return NextResponse.json({ success: false, message: 'Não autorizado.' }, { status: 401 });
    }

    let routeId: string | undefined;
    try {
      const body = await req.json();
      if (typeof body?.routeId === 'string' && body.routeId.trim()) {
        routeId = body.routeId.trim();
      }
    } catch {
      // Optional body: defaults to latest route
    }

    const route = await prisma.route.findFirst({
      where: {
        tenantId: auth.tenantId,
        ...(routeId ? { id: routeId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        driver: { select: { name: true } },
        vehicle: { select: { model: true, plate: true, consumption: true } },
        deliveries: {
          select: {
            status: true,
            isInsideGeofence: true,
            gpsSpeed: true,
          },
        },
      },
    });

    if (!route) {
      return NextResponse.json(
        { success: false, message: 'Nenhuma rota encontrada para auditar.' },
        { status: 404 }
      );
    }

    const totalDeliveries = route.deliveries.length;
    const completedDeliveries = route.deliveries.filter((d) => d.status === 'DELIVERED').length;
    const failedDeliveries = route.deliveries.filter((d) => d.status === 'FAILED').length;
    const outOfGeofenceDeliveries = route.deliveries.filter((d) => d.isInsideGeofence === false).length;
    const speeds = route.deliveries
      .map((d) => d.gpsSpeed)
      .filter((s): s is number => typeof s === 'number' && s > 0);
    const averageSpeedKmh =
      speeds.length > 0 ? speeds.reduce((a, b) => a + b, 0) / speeds.length : undefined;

    const audit = await performDeepRouteAuditWithAI({
      routeName: route.name,
      driverName: route.driver.name,
      vehicleModel: `${route.vehicle.model} (${route.vehicle.plate})`,
      vehicleConsumptionKmL: route.vehicle.consumption || 10,
      plannedDistanceKm: route.plannedDistance || 0,
      plannedTimeMinutes: route.plannedTime || 0,
      totalDeliveries,
      completedDeliveries,
      failedDeliveries,
      outOfGeofenceDeliveries,
      averageSpeedKmh,
    });

    return NextResponse.json({
      success: true,
      route: {
        id: route.id,
        name: route.name,
        driverName: route.driver.name,
        vehicleModel: `${route.vehicle.model} (${route.vehicle.plate})`,
      },
      audit,
    });
  } catch (error) {
    console.error('[AI Audit] Erro:', error);
    return NextResponse.json(
      { success: false, message: 'Erro interno ao auditar rota com Lumi 4B.' },
      { status: 500 }
    );
  }
}
