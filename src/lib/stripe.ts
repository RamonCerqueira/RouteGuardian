import Stripe from 'stripe';

let stripeInstance: Stripe | null = null;

export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY não está configurada no ambiente.');
  }

  if (!stripeInstance) {
    stripeInstance = new Stripe(key, {
      apiVersion: '2026-06-24.dahlia',
    });
  }

  return stripeInstance;
}

export function mapStripeSubscriptionStatus(status: string): string {
  const statusMap: Record<string, string> = {
    active: 'ACTIVE',
    trialing: 'TRIALING',
    past_due: 'PAST_DUE',
    canceled: 'CANCELED',
    unpaid: 'PAST_DUE',
    paused: 'INACTIVE',
    incomplete: 'INACTIVE',
    incomplete_expired: 'CANCELED',
  };

  return statusMap[status] || 'INACTIVE';
}

export function getSubscriptionPeriodEnd(subscription: Stripe.Subscription): Date | null {
  const periodEndTimestamp =
    (subscription.items?.data?.[0] as { current_period?: { end?: number } } | undefined)?.current_period?.end ??
    (subscription as unknown as { current_period_end?: number }).current_period_end;

  return periodEndTimestamp ? new Date(periodEndTimestamp * 1000) : null;
}

export function getAppBaseUrl(reqOrigin?: string | null): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (envUrl) return envUrl.replace(/\/+$/, '');
  if (reqOrigin) return reqOrigin.replace(/\/+$/, '');
  return 'http://localhost:7171';
}
