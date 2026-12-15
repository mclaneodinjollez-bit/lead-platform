FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
# The migration runner reads this file next to itself.
COPY --from=builder /app/src/db/schema.sql ./dist/db/schema.sql
RUN mkdir -p /app/uploads
EXPOSE 4000
# Update the database, then start the API and the follow-up worker.
CMD ["sh", "-c", "node dist/db/migrate.js && node dist/index.js"]
