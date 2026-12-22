import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAccessToken } from '@/lib/jwt';
import { getPlanByUserCount } from '@/lib/plans';

export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get('accessToken')?.value;
    if (!token) {
      return NextResponse.json({ success: false, message: 'Não autorizado.' }, { status: 401 });
    }

    const auth = verifyAccessToken(token);
    if (!auth) {
      return NextResponse.json({ success: false, message: 'Token inválido.' }, { status: 401 });
    }

    const [count, tenant] = await Promise.all([
      prisma.user.count({
        where: { tenantId: auth.tenantId, status: 'ACTIVE' },
      }),
      prisma.tenant.findUnique({
        where: { id: auth.tenantId },
        select: {
          subscriptionStatus: true,
          subscriptionEnd: true,
          trialEndsAt: true,
          stripeCustomerId: true,
          subscriptionId: true,
        },
      }),
    ]);

    const plan = getPlanByUserCount(count);

    return NextResponse.json({
      success: true,
      count,
      planId: plan.id,
      planName: plan.name,
      maxUsers: plan.maxUsers,
      subscriptionStatus: tenant?.subscriptionStatus ?? 'INACTIVE',
      subscriptionEnd: tenant?.subscriptionEnd?.toISOString() ?? null,
      trialEndsAt: tenant?.trialEndsAt?.toISOString() ?? null,
      hasStripeCustomer: Boolean(tenant?.stripeCustomerId),
      hasSubscription: Boolean(tenant?.subscriptionId),
    });
  } catch (error) {
    console.error('Error fetching user count:', error);
    return NextResponse.json({ success: false, message: 'Erro interno.' }, { status: 500 });
  }
}
