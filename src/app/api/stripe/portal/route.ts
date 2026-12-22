import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyAccessToken } from '@/lib/jwt';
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
    if (!tenant?.stripeCustomerId) {
      return NextResponse.json(
        { success: false, message: 'Nenhuma assinatura Stripe encontrada para esta empresa.' },
        { status: 404 }
      );
    }

    let returnPath = '/settings';
    try {
      const body = await req.json();
      if (body?.returnPath === '/subscription' || body?.returnPath === '/settings') {
        returnPath = body.returnPath;
      }
    } catch {
      // Optional body
    }

    const stripe = getStripe();
    const baseUrl = getAppBaseUrl(req.headers.get('origin'));

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: tenant.stripeCustomerId,
      return_url: `${baseUrl}${returnPath}`,
    });

    return NextResponse.json({ success: true, url: portalSession.url });
  } catch (error) {
    console.error('Stripe portal error:', error);
    return NextResponse.json(
      { success: false, message: 'Erro ao abrir portal de assinatura no Stripe.' },
      { status: 500 }
    );
  }
}
