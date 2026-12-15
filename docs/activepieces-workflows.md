# Activepieces Workflow Definitions

## Overview
Activepieces can be used as an optional automation layer. The platform works standalone, but Activepieces can orchestrate complex workflows.

## Recommended Workflows

### 1. Lead Enrichment Workflow
- **Trigger**: New lead created (webhook)
- **Steps**:
  1. Receive lead data from platform webhook
  2. Enrich with external data (optional)
  3. Update lead in platform via API
  4. Assign to sales rep based on rules

### 2. Requirement Distribution Workflow
- **Trigger**: Lead qualified
- **Steps**:
  1. Determine which requirements apply
  2. Send via WhatsApp (Evolution API)
  3. Send via Email (SMTP)
  4. Update lead status
  5. Schedule follow-ups

### 3. Follow-up Automation Workflow
- **Trigger**: Scheduled (cron)
- **Steps**:
  1. Query pending follow-ups from platform
  2. For each follow-up:
     - Check if lead has responded
     - Send message via appropriate channel
     - Update follow-up status
  3. Log results

### 4. Escalation Workflow
- **Trigger**: Lead inactive for 14 days
- **Steps**:
  1. Check lead status
  2. If no response, escalate to sales manager
  3. Send internal notification email
  4. Update lead status to "lost" (after 30 days)

### 5. Conversion Tracking Workflow
- **Trigger**: Lead status changed to "acquired"
- **Steps**:
  1. Send welcome email to customer
  2. Notify sales team
  3. Update CRM (Twenty CRM)
  4. Generate report

## Integration with Platform

### Webhook Endpoints
The platform exposes webhooks that Activepieces can trigger:
- `POST /api/webhooks/whatsapp/:tenantId` - WhatsApp messages
- Internal events can be exposed via additional webhook endpoints

### API Authentication
Use JWT tokens for API access from Activepieces HTTP steps.

## Setup Activepieces
1. Deploy Activepieces (Docker): `docker run -p 8080:80 activepieces/activepieces`
2. Create flows using the HTTP Request piece
3. Configure webhooks to point to platform endpoints
4. Test each flow independently

## Note
The platform includes a built-in follow-up engine (BullMQ + Redis) that handles most automation needs. Activepieces is recommended for complex, multi-step workflows that span multiple systems.
