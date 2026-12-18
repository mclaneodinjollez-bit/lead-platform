# Halo Halo — AI Lead Assistant

> Halo Halo is a multi-tenant SaaS platform where each business gets customizable AI agents for WhatsApp, Email and SMS: lead qualification, requirements delivery, knowledge base, automated follow-ups and team inbox — with subscriptions (Free Trial / Starter / Growth / Pro).
>
> Public-launch switches (Google sign-in, Stripe payments, platform SMTP for password-reset/verification mail, managed Evolution server) are environment variables — see `.env.example`. The Settings → Business "Platform readiness" checklist shows what is enabled. Google sign-in redirect URI: `<BASE_URL>/api/auth/google/callback`; Stripe webhook: `<BASE_URL>/api/subscription/webhook`.

An Express + PostgreSQL + React workspace for WhatsApp lead capture, qualification, follow-ups and conversion tracking, with pluggable email, SMS and AI providers.

## Architecture

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  WhatsApp   │────▶│  Evolution   │────▶│   Backend    │
│  (Cloud API)│     │  API Gateway │     │   (Node.js)  │
└─────────────┘     └──────────────┘     └──────┬───────┘
                                                │
                    ┌──────────────┐     ┌──────┴───────┐
                    │   Chatwoot   │◀────│  PostgreSQL  │
                    │  (Human Inbox)│     │   (Neon)     │
                    └──────────────┘     └──────┬───────┘
                                                │
                    ┌──────────────┐     ┌──────┴───────┐
                    │    Dify      │◀────│    Redis     │
                    │  (AI/RAG)    │     │   (Queues)   │
                    └──────────────┘     └──────────────┘
```

## Tech Stack

| Component | Technology | License |
|-----------|-----------|---------|
| Backend API | Node.js + Express + TypeScript | MIT |
| Frontend | React + Vite + Tailwind CSS | MIT |
| Database | PostgreSQL 16 | PostgreSQL License |
| Queue/Cache | Redis 7 | BSD-3-Clause |
| WhatsApp | Evolution API (Cloud API mode) | Apache 2.0 |
| AI | OpenAI-compatible (Dify supported) | - |
| Automation | Activepieces (optional) | MIT |
| Human Inbox | Chatwoot (optional) | MIT |

## Quick Start

### Prerequisites
- Node.js 22+
- PostgreSQL 16+ (or Neon cloud)
- Redis 7+

### 1. Clone and Install

```bash
git clone <repo-url>
cd whatsapp-lead-platform

# Backend
cd backend && npm install

# Frontend
cd ../frontend && npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your database URL, Redis URL, JWT secret, etc.
```

### 3. Run Database Migration

```bash
cd backend && npm run migrate
```

### 4. Start Services

```bash
# Terminal 1: Backend
cd backend && npm run dev

# Terminal 2: Frontend
cd frontend && npm run dev

# Terminal 3: Redis (if not already running)
redis-server
```

### 5. Access the Platform

- Frontend: http://localhost:5173
- Backend API: http://localhost:4000
- Health Check: http://localhost:4000/health

### 6. Initial Setup

1. Register your first admin account at http://localhost:5173/register
2. Go to Settings to configure WhatsApp, Email, and AI
3. Upload requirements and documents
4. Test the complete workflow

## Deploy on a VPS with HTTPS (recommended for real use)

One command sets the secrets, installs HTTPS certificates and starts the stack:

```bash
bash scripts/deploy.sh
```

Then open `https://your-domain` and finish the setup in the browser.
Full guide: [docs/deploy-vps.md](docs/deploy-vps.md)

## Docker Compose Deployment

```bash
# Configure environment
cp .env.example .env
# Edit .env with your secrets

# Start all services
docker compose up -d

# Run migrations
docker compose exec backend npm run migrate

# View logs
docker compose logs -f
```

## Environment Variables

See `.env.example` for all required variables.

## API Documentation

### Authentication
- `POST /api/auth/register` - Register first admin
- `POST /api/auth/login` - Login
- `GET /api/auth/me` - Get current user
- `POST /api/auth/invite` - Invite staff (admin)

### Leads
- `GET /api/leads` - List leads (with filters)
- `POST /api/leads` - Create lead
- `GET /api/leads/:id` - Get lead details
- `PUT /api/leads/:id` - Update lead
- `DELETE /api/leads/:id` - Delete lead
- `POST /api/leads/assign` - Bulk assign
- `GET /api/leads/export/csv` - Export CSV

### Conversations
- `GET /api/conversations` - List conversations
- `GET /api/conversations/:id/messages` - Get messages
- `POST /api/conversations/:id/messages` - Send message
- `PUT /api/conversations/:id` - Update conversation

### Requirements
- `GET /api/requirements` - List requirements
- `POST /api/requirements` - Create requirement
- `PUT /api/requirements/:id` - Update requirement
- `DELETE /api/requirements/:id` - Delete requirement
- `POST /api/requirements/:id/upload` - Upload file
- `POST /api/requirements/send-to-lead` - Send to lead

### Dashboard
- `GET /api/dashboard/stats` - Dashboard statistics
- `GET /api/dashboard/followups` - Follow-up calendar

### Settings
- `GET /api/settings` - Get tenant & settings
- `PUT /api/settings/tenant` - Update business info
- `PUT /api/settings/config` - Update configuration
- `GET /api/settings/users` - List users

### Webhooks
- `POST /api/webhooks/whatsapp/:tenantId` - WhatsApp webhook
- `GET /api/webhooks/whatsapp/:tenantId` - Webhook verification
- `POST /api/webhooks/email` - Email delivery status
- `POST /api/subscription/webhook` - Stripe events (`checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `invoice.payment_failed`, `customer.subscription.deleted`; signature-verified with `STRIPE_WEBHOOK_SECRET`)
- `POST /api/integration-events/:provider` - Integration Engine inbound events (per-connection signed token)

### Subscriptions and email compliance
- `GET /api/subscription` - Current plan, usage, period end and billing controls (`canManageBilling`, `cancelAtPeriodEnd`, `billingNote`)
- `POST /api/subscription/checkout` - Start Stripe Checkout (admin only; blocked while a paid plan is already active)
- `POST /api/subscription/cancel` - Schedule cancellation at period end (admin only, Stripe-billed plans only, audit-logged)
- `POST /api/subscription/resume` - Undo a scheduled cancellation before the period ends (admin only, audit-logged)
- `GET /api/compliance/unsubscribe?token=...` - Signed one-click unsubscribe link included in workspace emails
- `POST /api/compliance/unsubscribe` - Records the suppression and marks matching leads opted out (also accepts RFC 8058 one-click POST)

### Documents
- `GET /api/documents` - List documents
- `POST /api/documents/upload` - Upload document
- `DELETE /api/documents/:id` - Delete document

### Audit
- `GET /api/audit` - List audit logs

## WhatsApp Integration

### Evolution API Setup
1. Deploy Evolution API (included in Docker Compose)
2. Create an instance via the API or dashboard
3. Configure webhook URL: `https://your-domain/api/webhooks/whatsapp/{tenantId}`
4. For production, use WhatsApp Cloud API connection type

### Webhook Configuration
The platform receives incoming WhatsApp messages via webhook. Configure your Evolution API instance to send webhooks to:
```
POST /api/webhooks/whatsapp/{tenantId}
```

## Email Integration
Configure SMTP settings in the Settings page. Supports any SMTP provider (Gmail, SendGrid, Amazon SES, etc.).

## AI Assistant
Configure an OpenAI-compatible API (OpenAI, Dify, Ollama, etc.) in Settings. The AI assistant:
- Answers questions using the knowledge and instructions configured for the workspace
- Is instructed to avoid quoting prices or policies that are not in that knowledge (AI output can still be inaccurate — review conversations)
- Identifies buying intent
- Can hand over to a human when needed

Workspace emails sent through the configured mailbox include a signed one-click unsubscribe link and `List-Unsubscribe` headers; the public endpoint at `/api/compliance/unsubscribe` adds the recipient to the workspace suppression list and marks matching leads as opted out.

## Follow-up Engine
Automated follow-ups are scheduled when requirements are sent:
- 1st follow-up: 24 hours after requirements
- 2nd follow-up: 3 days after requirements
- 3rd follow-up: 7 days after requirements

Follow-ups are automatically cancelled when:
- Lead responds
- Lead converts (acquired)
- Lead opts out

## Lead Status Flow
```
NEW → CONTACTED → INFO COLLECTED → QUALIFIED → REQUIREMENTS SENT → FOLLOW-UP → INTERESTED → APPLICATION → ACQUIRED
```
Also supports: NOT INTERESTED, UNQUALIFIED, LOST, OPTED OUT

Only mark ACQUIRED after authorized confirmation.

## Security
- JWT authentication with role-based access control
- Encrypted credentials (AES-256-GCM)
- Webhook signature verification support
- Rate limiting
- Audit logging
- Tenant isolation

## Roles
- `super_admin` - Full access, can manage all tenants
- `admin` - Full access within tenant
- `sales_manager` - Manage leads and team
- `sales_rep` - Manage assigned leads
- `viewer` - Read-only access

## Backup & Recovery
See `docs/backup-recovery.md`

## License
This project uses open-source components with permissive licenses. See individual component licenses for details.
- Activepieces: MIT
- Evolution API: Apache 2.0
- Chatwoot: MIT (enterprise features separate)
- PostgreSQL: PostgreSQL License
- Dify: Apache 2.0 (with conditions)
- Typebot: FSL-1.1 (becomes Apache 2.0 after 2 years)
- Redis: BSD-3-Clause
- Twenty CRM: (check license)

## Paid Dependencies
- WhatsApp Business Cloud API: Meta charges per conversation (free tier available)
- OpenAI API: Pay per token (optional, can use free alternatives)
- Hosting: VPS/cloud costs vary
- Dify enterprise features: May require license for multi-tenant

## Support
For issues and questions, please open a GitHub issue: https://github.com/mclaneodinjollez-bit/lead-platform/issues
