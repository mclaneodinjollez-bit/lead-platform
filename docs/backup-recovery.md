# Backup and Recovery Guide

## Database Backup

### PostgreSQL (Neon)
Neon provides automatic backups and point-in-time recovery. For manual backups:

```bash
pg_dump $DATABASE_URL > backup_$(date +%Y%m%d_%H%M%S).sql
```

### PostgreSQL (Self-hosted)
```bash
# Full backup
pg_dump -U leadplatform -d leadplatform -F c -f backup.dump

# Restore
pg_restore -U leadplatform -d leadplatform backup.dump
```

### Automated Backups (Docker)
Add to crontab:
```bash
0 2 * * * docker compose exec -T postgres pg_dump -U leadplatform leadplatform | gzip > /backups/db_$(date +\%Y\%m\%d).sql.gz
```

## Redis Backup
Redis data is persisted via AOF. To backup:
```bash
redis-cli BGSAVE
cp /var/lib/redis/dump.rdb /backups/redis_$(date +%Y%m%d).rdb
```

## File Uploads Backup
```bash
tar -czf uploads_backup_$(date +%Y%m%d).tar.gz ./uploads/
```

## Full System Backup
```bash
# Stop services
docker compose down

# Backup volumes
docker run --rm -v leadplatform_postgres_data:/data -v $(pwd)/backups:/backup alpine tar czf /backup/postgres.tar.gz /data
docker run --rm -v leadplatform_uploads_data:/data -v $(pwd)/backups:/backup alpine tar czf /backup/uploads.tar.gz /data

# Restart
docker compose up -d
```

## Recovery

### Database Recovery
1. Stop the backend service
2. Restore from backup: `psql $DATABASE_URL < backup.sql`
3. Restart backend

### Full Recovery
1. Restore PostgreSQL data
2. Restore Redis data
3. Restore uploads directory
4. Restart all services: `docker compose up -d`

## Health Checks
- Backend: `GET /health`
- Database: `SELECT 1`
- Redis: `redis-cli ping`

## Monitoring
- Check logs: `docker compose logs -f backend`
- Check database connections: `SELECT count(*) FROM pg_stat_activity;`
- Check Redis memory: `redis-cli info memory`
