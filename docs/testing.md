# Testing Guide

## Manual Testing Checklist

### 1. Authentication
- [ ] Register first admin account
- [ ] Login with credentials
- [ ] Access protected routes without token (should redirect)
- [ ] Invite new staff member
- [ ] Login as invited user

### 2. Lead Management
- [ ] Create lead manually
- [ ] View lead list with pagination
- [ ] Search leads by name/phone/email
- [ ] Filter leads by status
- [ ] View lead detail page
- [ ] Update lead status
- [ ] Add notes to lead
- [ ] Delete lead
- [ ] Export leads as CSV

### 3. WhatsApp Integration
- [ ] Configure WhatsApp settings
- [ ] Send test webhook (simulate incoming message)
- [ ] Verify lead auto-creation from WhatsApp
- [ ] Test conversation flow (name → email → location → product)
- [ ] Test opt-out (send "stop")
- [ ] Test AI responses

### 4. Requirements
- [ ] Create requirement
- [ ] Upload file to requirement
- [ ] Send requirements to lead
- [ ] Verify follow-ups are scheduled
- [ ] Verify lead status changes to "requirements_sent"

### 5. Conversations
- [ ] View conversation list
- [ ] Open conversation detail
- [ ] Send manual message
- [ ] Verify message appears in chat

### 6. Follow-ups
- [ ] View follow-up calendar
- [ ] Verify pending follow-ups
- [ ] Test follow-up processing (wait or trigger manually)

### 7. Dashboard
- [ ] Verify all stat cards
- [ ] Check status distribution chart
- [ ] Review recent activity feed
- [ ] Check team performance table

### 8. Settings
- [ ] Update business info
- [ ] Configure WhatsApp
- [ ] Configure Email
- [ ] Configure AI
- [ ] Update follow-up rules

### 9. Documents
- [ ] Upload document
- [ ] View document list
- [ ] Delete document

### 10. Audit Logs
- [ ] View audit trail
- [ ] Verify actions are logged

## API Testing with curl

### Register
```bash
curl -X POST http://localhost:4000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@test.com","password":"password123","firstName":"Admin","lastName":"User","businessName":"Test Business"}'
```

### Login
```bash
curl -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@test.com","password":"password123"}'
```

### Create Lead
```bash
curl -X POST http://localhost:4000/api/leads \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"phone":"+1234567890","full_name":"John Doe","email":"john@test.com"}'
```

### Simulate WhatsApp Webhook
```bash
curl -X POST http://localhost:4000/api/webhooks/whatsapp/{tenantId} \
  -H "Content-Type: application/json" \
  -d '{"data":{"key":{"remoteJid":"1234567890@s.whatsapp.net"},"message":{"conversation":"Hello"}}}'
```

### Health Check
```bash
curl http://localhost:4000/health
```

## Load Testing
Use tools like k6 or Artillery for load testing:
```bash
# Example with k6
k6 run load-test.js
```

## Security Testing
- Test SQL injection on all inputs
- Test XSS on all text fields
- Verify JWT expiration
- Test rate limiting
- Verify tenant isolation (access other tenant's data)
- Test webhook signature verification
