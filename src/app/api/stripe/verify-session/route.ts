import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAccessToken, signAccessToken } from '@/lib/jwt';
import { getStripe, mapStripeSubscriptionStatus, getSubscriptionPeriodEnd } from '@/lib/stripe';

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

    const sessionId = req.nextUrl.searchParams.get('session_id');
    if (!sessionId) {
      return NextResponse.json({ success: false, message: 'session_id ausente.' }, { status: 400 });
    }

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['subscription'],
    });

    if (session.metadata?.tenantId !== auth.tenantId) {
      return NextResponse.json({ success: false, message: 'Sessão não pertence a esta empresa.' }, { status: 403 });
    }

    const tenant = await prisma.tenant.findUnique({ where: { id: auth.tenantId } });
    if (!tenant) {
      return NextResponse.json({ success: false, message: 'Empresa não encontrada.' }, { status: 404 });
    }

    const subscription =
      session.subscription && typeof session.subscription !== 'string'
        ? session.subscription
        : null;

    const subscriptionId =
      typeof session.subscription === 'string'
        ? session.subscription
        : subscription?.id ?? tenant.subscriptionId;

    const customerId =
      typeof session.customer === 'string'
        ? session.customer
        : session.customer?.id ?? tenant.stripeCustomerId;

    const isPaidOrComplete =
      session.status === 'complete' ||
      session.payment_status === 'paid' ||
      session.payment_status === 'no_payment_required';

    let newStatus = tenant.subscriptionStatus;
    let newPeriodEnd = tenant.subscriptionEnd;

    if (subscription) {
      newStatus = mapStripeSubscriptionStatus(subscription.status);
      const periodEnd = getSubscriptionPeriodEnd(subscription);
      if (periodEnd) newPeriodEnd = periodEnd;
    } else if (isPaidOrComplete) {
      newStatus = 'ACTIVE';
    }

    const updatedTenant = await prisma.tenant.update({
      where: { id: auth.tenantId },
      data: {
        ...(customerId ? { stripeCustomerId: customerId } : {}),
        ...(subscriptionId ? { subscriptionId } : {}),
        subscriptionStatus: newStatus,
        ...(newPeriodEnd ? { subscriptionEnd: newPeriodEnd } : {}),
      },
    });

    // Re-issue accessToken cookie with updated subscriptionStatus so middleware unlocks immediately
    const newAccessToken = signAccessToken({
      userId: auth.userId,
      email: auth.email,
      role: auth.role,
      tenantId: auth.tenantId,
      subscriptionStatus: updatedTenant.subscriptionStatus,
      trialEndsAt: updatedTenant.trialEndsAt?.toISOString(),
      tenantCreatedAt: updatedTenant.createdAt.toISOString(),
    });

    const response = NextResponse.json({
      success: true,
      subscriptionStatus: updatedTenant.subscriptionStatus,
      subscriptionEnd: updatedTenant.subscriptionEnd?.toISOString() ?? null,
    });

    response.cookies.set('accessToken', newAccessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60,
      path: '/',
    });

    return response;
  } catch (error) {
    console.error('[Stripe] Error verifying checkout session:', error);
    return NextResponse.json(
      { success: false, message: 'Não foi possível confirmar o pagamento no Stripe.' },
      { status: 500 }
    );
  }
}
