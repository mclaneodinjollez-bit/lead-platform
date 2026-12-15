import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Check, CheckCircle2, Crown, XCircle } from 'lucide-react';

interface PlanLimits {
  leads: number | null;
  users: number | null;
  agents: number | null;
  knowledgeFiles: number | null;
}

interface Plan {
  id: string;
  name: string;
  priceMonthly: number;
  description: string;
  limits: PlanLimits;
  features: string[];
}

const cardClass = 'rounded-2xl border border-gray-100 bg-white p-4 shadow-sm sm:p-6';

function limitLabel(value: number | null): string {
  return value === null ? 'Unlimited' : String(value);
}

function usageBar(label: string, used: number, limit: number | null) {
  const pct = limit === null ? 0 : Math.min(100, Math.round((used / Math.max(limit, 1)) * 100));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-medium text-gray-700">{label}</span>
        <span className="text-gray-500">
          {used} / {limit === null ? '∞' : limit}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-emerald-800" style={{ width: limit === null ? '100%' : `${pct}%` }} />
      </div>
    </div>
  );
}

export default function Subscription() {
  const { user } = useAuth();
  const canPay = user?.role === 'admin' || user?.role === 'super_admin';
  const [params] = useSearchParams();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [current, setCurrent] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const checkoutResult = params.get('checkout');

  useEffect(() => {
    Promise.all([api.get('/subscription/plans'), api.get('/subscription')])
      .then(([plansRes, currentRes]) => {
        setPlans(Array.isArray(plansRes.data?.plans) ? plansRes.data.plans : []);
        setCurrent(currentRes.data || null);
      })
      .catch((err: any) => setError(err.response?.data?.error || 'Could not load subscription details.'))
      .finally(() => setLoading(false));
  }, []);

  const checkout = async (planId: string) => {
    setBusyPlan(planId);
    setError('');
    try {
      const res = await api.post('/subscription/checkout', { plan: planId });
      const url = res.data?.url;
      if (url) {
        window.location.href = url;
        return;
      }
      setError('Checkout did not return a payment link. Try again.');
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not start checkout.');
    } finally {
      setBusyPlan(null);
    }
  };

  if (loading) {
    return <div className="flex min-h-[40vh] items-center justify-center text-sm text-gray-500">Loading subscription...</div>;
  }

  const currentPlan = plans.find((p) => p.id === current?.plan) || null;
  const trialDaysLeft = (() => {
    if (!current?.trialEndsAt) return null;
    const diff = new Date(current.trialEndsAt).getTime() - Date.now();
    return Math.max(0, Math.ceil(diff / (24 * 3600 * 1000)));
  })();
  const paymentsConfigured = Boolean(current?.paymentsConfigured);

  return (
    <div className="min-w-0">
      <div className="mb-5 flex items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-700 to-emerald-900 text-white shadow-md shadow-emerald-600/20">
          <Crown size={22} />
        </span>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Subscription</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">
            Choose the Halo Halo plan that fits your team. Upgrade anytime — your agents, knowledge and leads stay exactly where they are.
          </p>
        </div>
      </div>

      {checkoutResult === 'success' && (
        <div role="status" className="mb-4 flex max-w-4xl items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
          <span>Payment received — thank you! Your new plan activates within a minute. Refresh this page if it still shows the old plan.</span>
        </div>
      )}
      {checkoutResult === 'cancelled' && (
        <div className="mb-4 max-w-4xl rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
          Checkout was cancelled — no charge was made. You can pick a plan whenever you are ready.
        </div>
      )}
      {error && (
        <div role="alert" className="mb-4 flex max-w-4xl items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">
          <XCircle size={16} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {current && (
        <div className="mb-5 grid max-w-4xl grid-cols-1 gap-4 lg:grid-cols-2">
          <div className={cardClass}>
            <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">Current plan</p>
            <p className="halo-display mt-1 text-2xl font-extrabold text-gray-900">
              {currentPlan ? currentPlan.name : current.plan || 'Free'}
              <span className="ml-2 align-middle text-xs font-semibold capitalize text-emerald-600">
                {current.planStatus === 'trial' && trialDaysLeft !== null ? `· ${trialDaysLeft} trial days left` : current.planStatus ? `· ${String(current.planStatus).replace('_', ' ')}` : ''}
              </span>
            </p>
            {currentPlan && <p className="mt-1 break-words text-sm text-gray-500">{currentPlan.description}</p>}
            {current.currentPeriodEnd && (
              <p className="mt-2 text-xs text-gray-400">
                Current period ends {new Date(current.currentPeriodEnd).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}
              </p>
            )}
            {!paymentsConfigured && (
              <p className="mt-3 rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800">
                Online payments are not connected on this server yet, so upgrades cannot be charged here. Contact support to upgrade manually — nothing about your current plan changes in the meantime.
              </p>
            )}
            {!canPay && (
              <p className="mt-3 rounded-lg bg-gray-50 p-2.5 text-xs text-gray-600">
                Only a workspace administrator can change the plan.
              </p>
            )}
          </div>
          {currentPlan && current.usage && (
            <div className={`${cardClass} space-y-3`}>
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">Usage this period</p>
              {usageBar('Leads', current.usage.leads, currentPlan.limits.leads)}
              {usageBar('Team members', current.usage.users, currentPlan.limits.users)}
              {usageBar('AI agents', current.usage.agents, currentPlan.limits.agents)}
              {usageBar('Knowledge files', current.usage.knowledgeFiles, currentPlan.limits.knowledgeFiles)}
            </div>
          )}
        </div>
      )}

      <div className="grid max-w-6xl grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plans.map((plan) => {
          const isCurrent = current?.plan === plan.id;
          const isPaid = plan.priceMonthly > 0;
          return (
            <div
              key={plan.id}
              className={`relative flex flex-col rounded-2xl border bg-white p-5 shadow-sm ${
                isCurrent ? 'border-emerald-500 ring-2 ring-emerald-500/20' : 'border-gray-100'
              }`}
            >
              {isCurrent && (
                <span className="absolute -top-3 left-4 rounded-full bg-gradient-to-r from-emerald-700 to-emerald-900 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-white">
                  Current plan
                </span>
              )}
              <h2 className="halo-display text-lg font-extrabold text-gray-900">{plan.name}</h2>
              <p className="mt-1 flex-1 break-words text-sm text-gray-500">{plan.description}</p>
              <p className="mt-4">
                {plan.priceMonthly === 0 ? (
                  <span className="halo-display text-3xl font-extrabold text-gray-900">Free</span>
                ) : (
                  <>
                    <span className="halo-display text-3xl font-extrabold text-gray-900">${plan.priceMonthly}</span>
                    <span className="text-sm text-gray-500"> / month</span>
                  </>
                )}
              </p>
              <ul className="mt-4 space-y-2 border-t border-gray-100 pt-4 text-sm text-gray-600">
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {limitLabel(plan.limits.leads)} leads</li>
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {limitLabel(plan.limits.users)} team members</li>
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {limitLabel(plan.limits.agents)} AI agents</li>
                <li className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> {limitLabel(plan.limits.knowledgeFiles)} knowledge files</li>
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-emerald-600" /> <span className="break-words">{f}</span></li>
                ))}
              </ul>
              <button
                type="button"
                disabled={isCurrent || !isPaid || !canPay || busyPlan === plan.id}
                onClick={() => checkout(plan.id)}
                className={`mt-5 inline-flex h-11 w-full items-center justify-center rounded-xl text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                  isCurrent
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-gradient-to-r from-emerald-700 to-emerald-900 text-white shadow-md shadow-emerald-600/20 hover:from-emerald-800 hover:to-emerald-950'
                }`}
              >
                {isCurrent ? 'Current plan' : !isPaid ? 'Free trial' : busyPlan === plan.id ? 'Opening secure checkout...' : `Upgrade to ${plan.name}`}
              </button>
            </div>
          );
        })}
      </div>

      <p className="mt-5 max-w-4xl text-xs text-gray-400">
        Prices in USD, billed monthly through secure Stripe checkout. Cancel anytime — your plan stays active until the end of the paid period.
      </p>
    </div>
  );
}
