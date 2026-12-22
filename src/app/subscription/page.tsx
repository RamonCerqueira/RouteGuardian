'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  CreditCard,
  AlertTriangle,
  Clock,
  ArrowRight,
  ArrowLeft,
  Shield,
  CheckCircle,
  LogOut,
  Zap,
  Mail,
  Users,
  ExternalLink,
  XCircle,
} from 'lucide-react';
import { PLANS, getPlanByUserCount, type Plan, type PlanTier } from '@/lib/plans';

interface TenantBillingInfo {
  count: number;
  subscriptionStatus: string;
  subscriptionEnd: string | null;
  trialEndsAt: string | null;
  hasStripeCustomer: boolean;
  hasSubscription: boolean;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  ACTIVE: { label: 'Assinatura ativa', color: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
  TRIALING: { label: 'Período de teste', color: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  PAST_DUE: { label: 'Pagamento pendente', color: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  CANCELED: { label: 'Cancelada', color: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  INACTIVE: { label: 'Inativa', color: 'bg-slate-500/15 text-slate-300 border-slate-500/30' },
};

function SubscriptionContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const reason = searchParams.get('reason');
  const paymentParam = searchParams.get('payment');
  const sessionId = searchParams.get('session_id');

  const isTrialExpired = reason === 'trial_expired';
  const isCancelled = paymentParam === 'cancelled';
  const isSuccess = paymentParam === 'success';

  const [loadingPlanId, setLoadingPlanId] = useState<PlanTier | null>(null);
  const [portalLoading, setPortalLoading] = useState(false);
  const [verifying, setVerifying] = useState(Boolean(isSuccess && sessionId));
  const [verifiedMessage, setVerifiedMessage] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [billing, setBilling] = useState<TenantBillingInfo | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<PlanTier>('starter');

  const loadBillingInfo = async () => {
    try {
      const res = await fetch('/api/tenant/user-count');
      const data = await res.json();
      if (data.success) {
        const count = typeof data.count === 'number' ? data.count : 1;
        setBilling({
          count,
          subscriptionStatus: data.subscriptionStatus || 'INACTIVE',
          subscriptionEnd: data.subscriptionEnd || null,
          trialEndsAt: data.trialEndsAt || null,
          hasStripeCustomer: Boolean(data.hasStripeCustomer),
          hasSubscription: Boolean(data.hasSubscription),
        });
        setSelectedPlanId(getPlanByUserCount(count).id);
      }
    } catch {
      setBilling({
        count: 1,
        subscriptionStatus: 'INACTIVE',
        subscriptionEnd: null,
        trialEndsAt: null,
        hasStripeCustomer: false,
        hasSubscription: false,
      });
    }
  };

  useEffect(() => {
    loadBillingInfo();
  }, []);

  // Verify Checkout Session immediately after returning from Stripe
  useEffect(() => {
    if (!isSuccess || !sessionId) return;

    let cancelled = false;
    setVerifying(true);
    setError('');

    fetch(`/api/stripe/verify-session?session_id=${encodeURIComponent(sessionId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data.success) {
          setVerifiedMessage('Pagamento confirmado! Redirecionando para o painel...');
          setTimeout(() => {
            router.push('/dashboard?payment=success');
            router.refresh();
          }, 1500);
        } else {
          setError(data.message || 'Não foi possível confirmar o pagamento ainda.');
          setVerifying(false);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setError('Erro de conexão ao confirmar pagamento.');
        setVerifying(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isSuccess, sessionId, router]);

  const handleCheckout = async (plan: Plan) => {
    if (plan.priceCents === null) return;
    setLoadingPlanId(plan.id);
    setError('');
    try {
      const res = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: plan.id }),
      });
      const data = await res.json();
      if (data.success && data.url) {
        window.location.href = data.url;
      } else if (data.contactRequired) {
        setError('Sua empresa possui mais de 50 usuários. Entre em contato: contato@routeguardian.com');
      } else {
        setError(data.message || 'Erro ao iniciar pagamento no Stripe.');
      }
    } catch {
      setError('Erro de conexão. Tente novamente.');
    } finally {
      setLoadingPlanId(null);
    }
  };

  const handleOpenPortal = async () => {
    setPortalLoading(true);
    setError('');
    try {
      const res = await fetch('/api/stripe/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnPath: '/subscription' }),
      });
      const data = await res.json();
      if (data.success && data.url) {
        window.location.href = data.url;
      } else {
        setError(data.message || 'Erro ao abrir portal do Stripe.');
      }
    } catch {
      setError('Erro de conexão ao abrir portal do Stripe.');
    } finally {
      setPortalLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  };

  const userCount = billing?.count ?? 1;
  const statusInfo = billing
    ? STATUS_LABELS[billing.subscriptionStatus] || STATUS_LABELS.INACTIVE
    : null;
  const isTrialCurrentlyValid =
    billing &&
    billing.subscriptionStatus !== 'CANCELED' &&
    billing.trialEndsAt &&
    new Date(billing.trialEndsAt).getTime() > Date.now();
  const canReturnToDashboard =
    billing?.subscriptionStatus === 'ACTIVE' || Boolean(isTrialCurrentlyValid);

  const daysRemaining = billing?.trialEndsAt
    ? Math.max(0, Math.ceil((new Date(billing.trialEndsAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;

  if (verifying || verifiedMessage) {
    return (
      <div className="min-h-screen bg-[#070b14] flex items-center justify-center p-4">
        <div className="bg-[#0f172a] border border-emerald-500/30 rounded-2xl p-8 max-w-md w-full text-center shadow-2xl">
          <div className="w-14 h-14 mx-auto mb-5 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
            {verifiedMessage ? (
              <CheckCircle className="w-7 h-7 text-emerald-400" />
            ) : (
              <div className="w-6 h-6 border-2 border-emerald-400/30 border-t-emerald-400 rounded-full animate-spin" />
            )}
          </div>
          <h1 className="text-xl font-bold text-white mb-2">
            {verifiedMessage ? 'Assinatura confirmada!' : 'Confirmando pagamento...'}
          </h1>
          <p className="text-sm text-slate-400">
            {verifiedMessage || 'Estamos validando sua sessão com o Stripe. Isso leva apenas alguns segundos.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070b14] py-10 px-4 relative overflow-hidden">
      {/* Background glows */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[900px] h-[600px] rounded-full bg-indigo-600/8 blur-3xl" />
        <div className="absolute bottom-0 left-0 w-[400px] h-[400px] rounded-full bg-amber-500/5 blur-3xl" />
      </div>

      <div className="relative max-w-6xl mx-auto">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
          <div className="flex items-center gap-3">
            {canReturnToDashboard && (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white bg-slate-900/80 border border-slate-800 px-3.5 py-2 rounded-xl transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                Voltar ao painel
              </Link>
            )}
            {statusInfo && (
              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full border ${statusInfo.color}`}>
                <Zap className="w-3.5 h-3.5" />
                {statusInfo.label}
                {billing?.subscriptionStatus === 'TRIALING' && daysRemaining !== null && daysRemaining > 0
                  ? ` · ${daysRemaining} dia(s) restante(s)`
                  : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {billing?.hasStripeCustomer && (
              <button
                onClick={handleOpenPortal}
                disabled={portalLoading}
                className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-300 hover:text-white bg-indigo-600/15 hover:bg-indigo-600/25 border border-indigo-500/30 px-4 py-2 rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                {portalLoading ? 'Abrindo...' : 'Gerenciar Faturas / Cartão'}
              </button>
            )}
            <button
              id="btn-logout-subscription"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 px-3 py-2 rounded-xl transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sair
            </button>
          </div>
        </div>

        {/* Contextual banners */}
        {isTrialExpired && (
          <div className="bg-amber-500/10 border border-amber-500/25 rounded-2xl px-6 py-4 flex items-center gap-3 mb-6">
            <Clock className="w-5 h-5 text-amber-400 flex-shrink-0" />
            <div>
              <p className="text-amber-300 font-semibold text-sm">Período de teste encerrado</p>
              <p className="text-amber-400/80 text-xs mt-0.5">
                Seus 7 dias gratuitos expiraram. Escolha um plano abaixo para reativar imediatamente via Stripe.
              </p>
            </div>
          </div>
        )}

        {isCancelled && (
          <div className="bg-slate-800/80 border border-slate-700 rounded-2xl px-6 py-4 flex items-center gap-3 mb-6">
            <XCircle className="w-5 h-5 text-slate-300 flex-shrink-0" />
            <div>
              <p className="text-slate-200 font-semibold text-sm">Pagamento cancelado</p>
              <p className="text-slate-400 text-xs mt-0.5">
                Nenhuma cobrança foi realizada. Você pode tentar novamente quando estiver pronto.
              </p>
            </div>
          </div>
        )}

        {billing?.subscriptionStatus === 'PAST_DUE' && (
          <div className="bg-rose-500/10 border border-rose-500/25 rounded-2xl px-6 py-4 flex items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-400 flex-shrink-0" />
              <div>
                <p className="text-rose-300 font-semibold text-sm">Pagamento pendente</p>
                <p className="text-rose-400/80 text-xs mt-0.5">
                  Houve um problema ao cobrar seu cartão. Atualize seu método de pagamento no portal do Stripe.
                </p>
              </div>
            </div>
            {billing.hasStripeCustomer && (
              <button
                onClick={handleOpenPortal}
                disabled={portalLoading}
                className="text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white px-4 py-2 rounded-xl whitespace-nowrap cursor-pointer"
              >
                Atualizar cartão
              </button>
            )}
          </div>
        )}

        {error && (
          <div className="bg-red-500/10 border border-red-500/25 rounded-xl p-4 mb-6 text-red-400 text-sm text-center">
            {error}
          </div>
        )}

        {/* Heading */}
        <div className="text-center max-w-2xl mx-auto mb-10">
          <h1 className="text-3xl md:text-4xl font-bold text-white mb-3">
            Planos e Assinatura RouteGuardian
          </h1>
          <p className="text-slate-400 text-sm leading-relaxed">
            Pagamento seguro processado pelo <strong className="text-slate-200">Stripe</strong>.
            Sua empresa possui atualmente{' '}
            <span className="inline-flex items-center gap-1 text-indigo-300 font-semibold">
              <Users className="w-3.5 h-3.5" />
              {userCount} {userCount === 1 ? 'usuário ativo' : 'usuários ativos'}
            </span>
            . Você pode fazer upgrade a qualquer momento.
          </p>
        </div>

        {/* Plans grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {PLANS.map((plan) => {
            const isContact = plan.priceCents === null;
            const isRecommended = plan.id === selectedPlanId;
            const isBelowUserCount = plan.maxUsers !== null && userCount > plan.maxUsers;
            const isLoadingThis = loadingPlanId === plan.id;

            return (
              <div
                key={plan.id}
                className={`relative flex flex-col rounded-2xl border p-6 transition-all duration-200 ${
                  isRecommended
                    ? 'bg-gradient-to-b from-indigo-600/15 to-[#0f172a] border-indigo-500/50 shadow-xl shadow-indigo-600/15'
                    : 'bg-[#0f172a] border-white/10'
                } ${isBelowUserCount ? 'opacity-60' : ''}`}
              >
                {(isRecommended || plan.badge) && (
                  <span
                    className={`absolute -top-3 left-1/2 -translate-x-1/2 text-[10px] font-bold uppercase tracking-wider px-3 py-1 rounded-full whitespace-nowrap ${
                      isRecommended
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-800 text-slate-300 border border-white/10'
                    }`}
                  >
                    {isRecommended ? 'Recomendado para você' : plan.badge}
                  </span>
                )}

                <div className="mb-4">
                  <h2 className="text-lg font-bold text-white">{plan.name}</h2>
                  <p className="text-xs text-slate-400 mt-1">{plan.description}</p>
                </div>

                <div className="mb-5 pb-5 border-b border-white/10">
                  {isContact ? (
                    <p className="text-2xl font-bold text-white">Sob consulta</p>
                  ) : (
                    <div className="flex items-baseline gap-1">
                      <span className="text-slate-400 text-sm">R$</span>
                      <span className="text-3xl font-bold text-white">
                        {Math.floor(plan.priceCents! / 100)}
                      </span>
                      <span className="text-xl font-bold text-white">
                        ,{String(plan.priceCents! % 100).padStart(2, '0')}
                      </span>
                      <span className="text-slate-400 text-xs">/mês</span>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500 mt-1">
                    {plan.maxUsers === null
                      ? 'Mais de 50 usuários'
                      : plan.maxUsers === 1
                      ? '1 usuário ativo'
                      : `Até ${plan.maxUsers} usuários ativos`}
                  </p>
                </div>

                <ul className="space-y-2 mb-6 flex-1">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2 text-xs text-slate-300">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0 mt-0.5" />
                      {feature}
                    </li>
                  ))}
                </ul>

                {isContact ? (
                  <a
                    id="btn-contact-sales"
                    href="mailto:contato@routeguardian.com?subject=Plano%20Custom%20RouteGuardian"
                    className="w-full bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-violet-200 font-semibold py-2.5 px-4 rounded-xl transition-all flex items-center justify-center gap-2 text-sm"
                  >
                    <Mail className="w-4 h-4" />
                    Falar com vendas
                  </a>
                ) : (
                  <button
                    id={`btn-subscribe-${plan.id}`}
                    onClick={() => handleCheckout(plan)}
                    disabled={isBelowUserCount || loadingPlanId !== null}
                    className={`w-full font-semibold py-2.5 px-4 rounded-xl transition-all flex items-center justify-center gap-2 text-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      isRecommended
                        ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25'
                        : 'bg-white/10 hover:bg-white/15 text-white border border-white/10'
                    }`}
                  >
                    {isLoadingThis ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        Abrindo Stripe...
                      </>
                    ) : isBelowUserCount ? (
                      'Usuários acima do limite'
                    ) : (
                      <>
                        <CreditCard className="w-4 h-4" />
                        Assinar {plan.name}
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Security footer */}
        <div className="flex flex-wrap items-center justify-center gap-4 mt-8 text-xs text-slate-500">
          <span className="flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-emerald-500" />
            Pagamento 100% seguro via Stripe
          </span>
          <span>·</span>
          <span>Cancele a qualquer momento sem multas</span>
          <span>·</span>
          <span>Dados criptografados com SSL</span>
        </div>
      </div>
    </div>
  );
}

export default function SubscriptionPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#070b14] flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin" />
        </div>
      }
    >
      <SubscriptionContent />
    </Suspense>
  );
}
