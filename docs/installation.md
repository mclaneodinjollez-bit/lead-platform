# Installation Guide

## Option 1: Docker Compose (Recommended)

### Prerequisites
- Docker 24+ and Docker Compose 2.20+
- 4GB RAM minimum, 8GB recommended
- 20GB disk space

### Steps

1. Clone the repository:
```bash
git clone <repo-url>
cd whatsapp-lead-platform
```

2. Create environment file:
```bash
cp .env.example .env
```

3. Edit `.env` with your configuration:
   - Set `JWT_SECRET` to a random 32+ character string
   - Set `ENCRYPTION_KEY` to a 32 character string
   - Set `DB_PASSWORD` for PostgreSQL
   - Set `EVOLUTION_API_KEY` for WhatsApp gateway

4. Start all services:
```bash
docker compose up -d
```

5. Run database migration:
```bash
docker compose exec backend npm run migrate
```

6. Access the platform:
   - Frontend: http://localhost:5173
   - Backend API: http://localhost:4000
   - Evolution API: http://localhost:8080

7. Register your first admin account at http://localhost:5173/register

## Option 2: Manual Installation

### Prerequisites
- Node.js 22+
- PostgreSQL 16+
- Redis 7+

### Backend Setup

1. Install dependencies:
```bash
cd backend
npm install
```

2. Configure environment:
```bash
cp ../.env.example .env
# Edit .env
```

3. Run migration:
```bash
npm run migrate
```

4. Start backend:
```bash
npm run dev  # development
npm run build && npm start  # production
```

### Frontend Setup

1. Install dependencies:
```bash
cd frontend
npm install
```

2. Start frontend:
```bash
npm run dev  # development (port 5173)
npm run build  # production build
```

### Redis Setup
```bash
# Ubuntu/Debian
sudo apt install redis-server
sudo systemctl start redis

# macOS
brew install redis
brew services start redis

# Docker
docker run -d -p 6379:6379 redis:7-alpine
```

## Post-Installation Setup Wizard

After installation, follow these steps in the dashboard:

1. **Register Admin** - Create your first administrator account
2. **Business Branding** - Set business name, logo, colors
3. **WhatsApp Connection** - Configure Evolution API URL, key, and instance
4. **Email Configuration** - Set up SMTP for email delivery
5. **Upload Documents** - Add requirements, brochures, forms
6. **AI Knowledge Base** - Configure AI provider and system prompt
7. **Follow-up Rules** - Set follow-up schedule
8. **Invite Staff** - Add team members
9. **Test Workflow** - Send test message and verify end-to-end

## Health Checks

```bash
# Backend health
curl http://localhost:4000/health

# Database
psql $DATABASE_URL -c "SELECT 1"

# Redis
redis-cli ping
```

## Troubleshooting

### Database connection failed
- Check DATABASE_URL in .env
- Verify PostgreSQL is running
- Check firewall/network settings

### Redis connection failed
- Check REDIS_URL in .env
- Verify Redis is running
- Check Redis password if configured

### WhatsApp not connecting
- Verify Evolution API is running
- Check API URL and key in settings
- Ensure webhook URL is accessible from Evolution API

### Frontend can't reach backend
- Check Vite proxy configuration
- Verify backend is running on port 4000
- Check CORS settings
