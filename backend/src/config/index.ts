import dotenv from 'dotenv';
dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

// In production, refuse to start with missing or well-known default secrets.
// This prevents shipped default keys from protecting real customer data.
function requiredSecret(name: string, fallback: string): string {
  const value = process.env[name];
  if (value && value.trim()) return value.trim();
  if (isProduction) {
    throw new Error(`${name} must be set to a strong random value in production.`);
  }
  return fallback;
}

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv,
  isProduction,
  databaseUrl: process.env.DATABASE_URL!,
  redisUrl: process.env.REDIS_URL || '',
  jwtSecret: requiredSecret('JWT_SECRET', 'change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  encryptionKey: requiredSecret('ENCRYPTION_KEY', '32-char-encryption-key-change-me!'),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  baseUrl: (process.env.BASE_URL || '').replace(/\/$/, ''),
  uploadDir: process.env.UPLOAD_DIR || './uploads',
  maxFileSize: parseInt(process.env.MAX_FILE_SIZE || '10485760', 10), // 10MB

  // Optional platform-managed Evolution API server for one-click QR setup.
  evolutionUrl: (process.env.EVOLUTION_API_URL || process.env.EVOLUTION_SERVER_URL || '').replace(/\/$/, ''),
  evolutionApiKey: process.env.EVOLUTION_API_KEY || '',

  // Optional OAuth apps for one-click "Sign in with Google/Microsoft" email setup.
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
  microsoftClientId: process.env.MICROSOFT_CLIENT_ID || '',
  microsoftClientSecret: process.env.MICROSOFT_CLIENT_SECRET || '',
  microsoftTenantId: process.env.MICROSOFT_TENANT_ID || 'common',

  // Subscriptions (Stripe). Optional: without a secret key the Subscription
  // page shows plans but checkout is disabled with a clear message.
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  stripePriceStarter: process.env.STRIPE_PRICE_STARTER || '',
  stripePriceGrowth: process.env.STRIPE_PRICE_GROWTH || '',
  stripePricePro: process.env.STRIPE_PRICE_PRO || '',

  // Firebase project for Google sign-in (web api key lives on the frontend as
  // VITE_FIREBASE_API_KEY; the project id is public and used to verify tokens).
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID || 'halo-halo-b40cb',

  // Meta WhatsApp Embedded Signup (OAuth). App ID + config ID are public;
  // the app secret stays server-side only.
  metaAppId: process.env.META_APP_ID || '',
  metaAppSecret: process.env.META_APP_SECRET || '',
  metaEmbeddedConfigId: process.env.META_EMBEDDED_CONFIG_ID || '',

  // Platform-level FREE AI providers. When a workspace has no key of its own,
  // the assistant falls back to one of these server keys (free tiers).
  groqApiKey: process.env.GROQ_API_KEY || '',
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '',
  aiFreeProvider: process.env.AI_FREE_PROVIDER || '',
  aiFreeModel: process.env.AI_FREE_MODEL || '',
  // Self-hosted Ollama (VPS/tunnel) as the final free fallback in the chain.
  platformOllamaUrl: process.env.PLATFORM_OLLAMA_URL || '',
  platformOllamaModel: process.env.PLATFORM_OLLAMA_MODEL || 'qwen3:8b',
  // Per-workspace daily cap for PLATFORM-funded AI calls (0 = unlimited).
  // Tenant-owned keys/local providers are never capped by this.
  aiPlatformDailyLimit: (() => {
    const n = parseInt(process.env.AI_PLATFORM_DAILY_REQUESTS || '1000', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  })(),
};

export default config;
