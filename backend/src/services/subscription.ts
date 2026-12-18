// Subscription plans and trial logic (pure helpers + DB lookup).
// Legacy tenants (created before subscriptions) have plan_status 'none' and are
// never blocked; new workspaces start on a 14-day trial.

export interface PlanLimits {
  leads: number | null;
  users: number | null;
  agents: number | null;
  knowledgeFiles: number | null;
}

export interface Plan {
  id: string;
  name: string;
  priceMonthly: number;
  description: string;
  limits: PlanLimits;
  features: string[];
}

export const PLANS: Plan[] = [
  {
    id: 'trial',
    name: 'Free Trial',
    priceMonthly: 0,
    description: '14 days to explore Halo Halo with your whole team setup.',
    limits: { leads: 100, users: 1, agents: 1, knowledgeFiles: 10 },
    features: ['WhatsApp + Email + SMS channels', '1 AI agent', '100 leads', 'Knowledge base', 'Follow-ups and automation rules'],
  },
  {
    id: 'starter',
    name: 'Starter',
    priceMonthly: 19,
    description: 'For small businesses getting their first AI sales assistant.',
    limits: { leads: 500, users: 3, agents: 3, knowledgeFiles: 50 },
    features: ['Everything in Trial', '500 leads', '3 team members', '3 AI agents', 'Email + WhatsApp + SMS'],
  },
  {
    id: 'growth',
    name: 'Growth',
    priceMonthly: 49,
    description: 'For growing teams running campaigns and multiple agents.',
    limits: { leads: 5000, users: 10, agents: null, knowledgeFiles: 500 },
    features: ['Everything in Starter', '5,000 leads', '10 team members', 'Unlimited agents', 'Automation rules + knowledge files'],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceMonthly: 99,
    description: 'For high-volume sales teams that need it all without limits.',
    limits: { leads: null, users: null, agents: null, knowledgeFiles: null },
    features: ['Everything in Growth', 'Unlimited leads and team members', 'Unlimited agents and knowledge files', 'Priority support'],
  },
];

export const PAID_PLAN_IDS = ['starter', 'growth', 'pro'];

export function planById(id: string): Plan | null {
  return PLANS.find((p) => p.id === id) || null;
}

export interface StripeCancelEligibility {
  /** True when the workspace can schedule or undo cancellation from the app. */
  canManageBilling: boolean;
  /** Plain-language reason shown when in-app cancellation is unavailable. */
  reason: string | null;
}

/**
 * Decide whether a workspace can cancel (or resume) a paid subscription from
 * the Subscription page. Never assumes a Stripe subscription exists just
 * because the plan field says so: manually upgraded workspaces must not be
 * shown a button that would fail.
 */
export function stripeCancelEligibility(row: any, hasStripeKey: boolean): StripeCancelEligibility {
  if (!row) return { canManageBilling: false, reason: 'Workspace not found.' };
  // Only workspaces with no active paid Stripe subscription (trial, ended, or
  // legacy free) can manage billing from the app.
  const paidPlan = PAID_PLAN_IDS.includes(String(row.plan || ''));
  if (!paidPlan) {
    return { canManageBilling: false, reason: 'Free and trial workspaces have no paid subscription to cancel.' };
  }
  const status = String(row.plan_status || '');
  if (status === 'cancelled' || status === 'expired') {
    return {
      canManageBilling: false,
      reason: 'This subscription has ended. Choose a plan in Subscription to start a new one.',
    };
  }
  if (!hasStripeKey) {
    return { canManageBilling: false, reason: 'Online payments are not connected on this server. Contact support to cancel your plan.' };
  }
  if (row.cancel_at_period_end) return { canManageBilling: true, reason: null };
  if (!row.stripe_subscription_id && !row.stripe_customer_id) {
    return {
      canManageBilling: false,
      reason: 'This plan was not billed through Stripe here. Contact support to cancel or change it.',
    };
  }
  return { canManageBilling: true, reason: null };
}

// Returns a human-readable reason when the tenant must upgrade, else null.
export function subscriptionBlockReason(row: any, now: Date = new Date()): string | null {
  if (!row) return null;
  const status = String(row.plan_status || 'none');
  const parse = (v: any) => (v ? new Date(v).getTime() : NaN);

  if (status === 'trial') {
    const end = parse(row.trial_ends_at);
    if (!Number.isNaN(end) && end < now.getTime()) {
      return 'Your free trial has ended. Choose a plan in Subscription to keep creating leads, agents and team members.';
    }
    return null;
  }

  if (status === 'cancelled' || status === 'expired') {
    const end = parse(row.current_period_end);
    if (!Number.isNaN(end) && end < now.getTime()) {
      return 'Your subscription is no longer active. Reactivate a plan in Subscription to continue.';
    }
    return null;
  }

  if (status === 'past_due') {
    const end = parse(row.current_period_end);
    // 3-day grace period after a failed payment before hard-blocking writes.
    if (!Number.isNaN(end) && now.getTime() > end + 3 * 24 * 3600 * 1000) {
      return 'Your last payment failed and the grace period has ended. Update billing in Subscription to continue.';
    }
  }

  return null;
}

export function trialEndsAt(days = 14): Date {
  return new Date(Date.now() + days * 24 * 3600 * 1000);
}
