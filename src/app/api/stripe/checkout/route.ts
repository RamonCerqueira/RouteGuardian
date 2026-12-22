import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAccessToken } from '@/lib/jwt';
import { getPlanByUserCount, PLANS, type Plan } from '@/lib/plans';
import { getStripe, getAppBaseUrl } from '@/lib/stripe';

function getAuthenticatedUser(req: NextRequest) {
  const token = req.cookies.get('accessToken')?.value;
  if (!token) return null;
  return verifyAccessToken(token);
}

export async function POST(req: NextRequest) {
  try {
    const auth = getAuthenticatedUser(req);
    if (!auth) {
      return NextResponse.json({ success: false, message: 'Não autorizado.' }, { status: 401 });
    }

    if (auth.role === 'DRIVER') {
      return NextResponse.json(
        { success: false, message: 'Apenas administradores podem gerenciar a assinatura.' },
        { status: 403 }
      );
    }

    const tenant = await prisma.tenant.findUnique({ where: { id: auth.tenantId } });
    if (!tenant) {
      return NextResponse.json({ success: false, message: 'Empresa não encontrada.' }, { status: 404 });
    }

    // Optional requested planId (allows proactive upgrades from Starter -> Business -> Enterprise)
    let requestedPlanId: string | undefined;
    try {
      const body = await req.json();
      if (body && typeof body.planId === 'string') {
        requestedPlanId = body.planId;
      }
    } catch {
      // Empty body is valid — auto-select based on active user count
    }

    // Count active users to validate/select the right plan
    const activeUserCount = await prisma.user.count({
      where: { tenantId: tenant.id, status: 'ACTIVE' },
    });

    const minRequiredPlan = getPlanByUserCount(activeUserCount);
    let plan: Plan = minRequiredPlan;

    if (requestedPlanId) {
      const found = PLANS.find((p) => p.id === requestedPlanId);
      if (!found) {
        return NextResponse.json({ success: false, message: 'Plano inválido.' }, { status: 400 });
      }
      if (found.maxUsers !== null && activeUserCount > found.maxUsers) {
        return NextResponse.json(
          {
            success: false,
            message: `Sua empresa tem ${activeUserCount} usuários ativos. O plano ${found.name} suporta até ${found.maxUsers}.`,
          },
          { status: 400 }
        );
      }
      plan = found;
    }

    // 50+ users or contact plan -> no fixed price, must contact sales
    if (plan.priceCents === null) {
      return NextResponse.json(
        {
          success: false,
          message: 'Sua empresa possui mais de 50 usuários. Entre em contato para um plano personalizado.',
          contactRequired: true,
        },
        { status: 422 }
      );
    }

    const stripe = getStripe();
    const baseUrl = getAppBaseUrl(req.headers.get('origin'));

    // Create or retrieve Stripe customer
    let customerId = tenant.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: auth.email,
        name: tenant.name,
        metadata: { tenantId: tenant.id },
      });
      customerId = customer.id;
      await prisma.tenant.update({
        where: { id: tenant.id },
        data: { stripeCustomerId: customer.id },
      });
    }

    // Compute remaining free trial days (do NOT grant another 7-day trial if expired or already subscribed once)
    let trialPeriodDays: number | undefined;
    if (!tenant.subscriptionId) {
      if (!tenant.trialEndsAt) {
        trialPeriodDays = 7;
      } else {
        const msRemaining = tenant.trialEndsAt.getTime() - Date.now();
        const daysRemaining = Math.floor(msRemaining / (1000 * 60 * 60 * 24));
        if (daysRemaining >= 1) {
          trialPeriodDays = Math.min(daysRemaining, 7);
        }
      }
    }

    // Create Stripe Checkout Session
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      locale: 'pt-BR',
      allow_promotion_codes: true,
      line_items: [
        {
          price_data: {
            currency: 'brl',
            product_data: {
              name: `RouteGuardian — Plano ${plan.name}`,
              description: plan.description,
              images: [`${baseUrl}/icon-192.png`],
            },
            unit_amount: plan.priceCents,
            recurring: { interval: 'month' },
          },
          quantity: 1,
        },
      ],
      subscription_data: {
        metadata: { tenantId: tenant.id, planId: plan.id },
        ...(trialPeriodDays ? { trial_period_days: trialPeriodDays } : {}),
      },
      success_url: `${baseUrl}/subscription?payment=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/subscription?payment=cancelled`,
      metadata: { tenantId: tenant.id, planId: plan.id },
    });

    return NextResponse.json({
      success: true,
      url: session.url,
      plan: plan.id,
      trialPeriodDays: trialPeriodDays ?? 0,
    });
  } catch (error: unknown) {
    console.error('Stripe checkout error:', error);
    const message = error instanceof Error ? error.message : 'Erro ao criar sessão de pagamento.';
    return NextResponse.json(
      {
        success: false,
        message: message.includes('STRIPE_SECRET_KEY')
          ? 'Pagamento temporariamente indisponível (chave do Stripe não configurada).'
          : 'Erro ao criar sessão de pagamento. Tente novamente.',
      },
      { status: 500 }
    );
  }
}
