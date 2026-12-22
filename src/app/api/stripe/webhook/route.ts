import { NextRequest, NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { prisma } from '@/lib/prisma';
import { getStripe, mapStripeSubscriptionStatus, getSubscriptionPeriodEnd } from '@/lib/stripe';

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error('[Stripe] STRIPE_WEBHOOK_SECRET is not configured.');
    return NextResponse.json({ error: 'Webhook secret not configured' }, { status: 500 });
  }

  const body = await req.text();
  const signature = req.headers.get('stripe-signature');

  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 400 });
  }

  const stripe = getStripe();
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid signature';
    console.error('Stripe webhook signature verification failed:', message);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const tenantId = session.metadata?.tenantId;
        if (!tenantId) break;

        const customerId =
          typeof session.customer === 'string' ? session.customer : session.customer?.id ?? null;
        const subscriptionId =
          typeof session.subscription === 'string'
            ? session.subscription
            : session.subscription?.id ?? null;

        let nextStatus = 'ACTIVE';
        let periodEnd: Date | null = null;

        if (subscriptionId) {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          nextStatus = mapStripeSubscriptionStatus(subscription.status);
          periodEnd = getSubscriptionPeriodEnd(subscription);
        }

        await prisma.tenant.update({
          where: { id: tenantId },
          data: {
            ...(customerId ? { stripeCustomerId: customerId } : {}),
            ...(subscriptionId ? { subscriptionId } : {}),
            subscriptionStatus: nextStatus,
            ...(periodEnd ? { subscriptionEnd: periodEnd } : {}),
          },
        });
        console.log(`[Stripe] Checkout completed for tenant: ${tenantId} → ${nextStatus}`);
        break;
      }

      case 'customer.subscription.trial_will_end': {
        const subscription = event.data.object as Stripe.Subscription;
        const tenantId = subscription.metadata?.tenantId;
        console.log(`[Stripe] Trial ending soon for tenant: ${tenantId}`);
        break;
      }

      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        const tenantId = subscription.metadata?.tenantId;
        if (!tenantId) break;

        const status = mapStripeSubscriptionStatus(subscription.status);
        const periodEnd = getSubscriptionPeriodEnd(subscription);

        await prisma.tenant.update({
          where: { id: tenantId },
          data: {
            subscriptionId: subscription.id,
            subscriptionStatus: status,
            ...(periodEnd ? { subscriptionEnd: periodEnd } : {}),
          },
        });
        console.log(`[Stripe] Subscription updated: ${tenantId} → ${status}`);
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const tenantId = subscription.metadata?.tenantId;
        if (!tenantId) break;

        await prisma.tenant.update({
          where: { id: tenantId },
          data: {
            subscriptionStatus: 'CANCELED',
            subscriptionEnd: new Date(),
          },
        });
        console.log(`[Stripe] Subscription cancelled for tenant: ${tenantId}`);
        break;
      }

      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as Stripe.Invoice;
        const subRef =
          (invoice as unknown as { parent?: { subscription_details?: { subscription?: string } } }).parent
            ?.subscription_details?.subscription ??
          (invoice as unknown as { subscription?: string }).subscription;
        if (!subRef) break;

        const subscription = await stripe.subscriptions.retrieve(subRef);
        const tenantId = subscription.metadata?.tenantId;
        if (!tenantId) break;

        const periodEnd = getSubscriptionPeriodEnd(subscription);

        await prisma.tenant.update({
          where: { id: tenantId },
          data: {
            subscriptionId: subscription.id,
            subscriptionStatus: 'ACTIVE',
            ...(periodEnd ? { subscriptionEnd: periodEnd } : {}),
          },
        });
        console.log(`[Stripe] Payment succeeded for tenant: ${tenantId}`);
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const subRef =
          (invoice as unknown as { parent?: { subscription_details?: { subscription?: string } } }).parent
            ?.subscription_details?.subscription ??
          (invoice as unknown as { subscription?: string }).subscription;
        if (!subRef) break;

        const subscription = await stripe.subscriptions.retrieve(subRef);
        const tenantId = subscription.metadata?.tenantId;
        if (!tenantId) break;

        await prisma.tenant.update({
          where: { id: tenantId },
          data: { subscriptionStatus: 'PAST_DUE' },
        });
        console.log(`[Stripe] Payment failed for tenant: ${tenantId}`);
        break;
      }

      default:
        console.log(`[Stripe] Unhandled event type: ${event.type}`);
    }
  } catch (error) {
    console.error('[Stripe] Webhook handler error:', error);
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
