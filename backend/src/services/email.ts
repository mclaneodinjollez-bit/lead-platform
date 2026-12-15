import nodemailer from 'nodemailer';
import { getTenantSettings } from './tenant-settings';
import { getEmailOAuthConfig, refreshOAuthAccessToken, type EmailOAuthProvider } from './email-oauth';
import { signFilePath } from '../utils/file-links';

function escapeHtml(value: any): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(value: any): string | null {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString();
  } catch {
    // Ignore malformed links.
  }
  return null;
}

export class EmailService {
  private transporter: nodemailer.Transporter;
  private fromName: string;
  private fromEmail: string;

  constructor(settings: any, oauthAccessToken?: string | null) {
    const oauthConfig = oauthAccessToken ? getEmailOAuthConfig(settings.email_auth_type) : null;
    const auth = oauthAccessToken
      ? {
          type: 'OAuth2',
          user: settings.smtp_user || settings.email_connected_email || settings.smtp_from_email,
          clientId: oauthConfig?.clientId || '',
          clientSecret: oauthConfig?.clientSecret || '',
          refreshToken: settings.email_oauth_refresh_token,
          accessToken: oauthAccessToken,
        }
      : {
          user: settings.smtp_user,
          pass: settings.smtp_password,
        };

    const transportOptions: any = {
      host: settings.smtp_host || oauthConfig?.smtpHost,
      port: settings.smtp_port || oauthConfig?.smtpPort || 587,
      secure: settings.smtp_secure ?? oauthConfig?.smtpSecure ?? false,
      auth,
    };
    this.transporter = nodemailer.createTransport(transportOptions);
    this.fromName = settings.smtp_from_name || 'Sales Team';
    this.fromEmail = settings.smtp_from_email || settings.smtp_user;
  }

  get sender(): string {
    return this.fromEmail;
  }

  // Check that the SMTP server accepts our login.
  async verify(): Promise<boolean> {
    await this.transporter.verify();
    return true;
  }

  async sendEmail(to: string, subject: string, html: string, text?: string): Promise<any> {
    const info = await this.transporter.sendMail({
      from: `"${this.fromName}" <${this.fromEmail}>`,
      to,
      subject,
      text: text || html.replace(/<[^>]*>/g, ''),
      html,
    });
    return info;
  }

  async sendWelcomeEmail(to: string, name: string, businessName: string): Promise<any> {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #25D366;">Welcome to ${escapeHtml(businessName)}!</h2>
        <p>Dear ${escapeHtml(name || 'Valued Customer')},</p>
        <p>Thank you for reaching out to us. We're excited to connect with you!</p>
        <p>Our team will be in touch shortly to assist you with your inquiry.</p>
        <p>If you have any questions in the meantime, feel free to reply to this email.</p>
        <br>
        <p>Best regards,<br>${escapeHtml(businessName)} Team</p>
      </div>
    `;
    return this.sendEmail(to, `Welcome to ${businessName}!`, html);
  }

  // Send selected requirements to a lead. Files and external links are included.
  async sendRequirementsEmail(
    to: string,
    name: string,
    businessName: string,
    requirements: any[],
    baseUrl?: string
  ): Promise<any> {
    const base = (baseUrl || '').replace(/\/$/, '');
    let reqHtml = '';
    for (const r of requirements) {
      reqHtml += `<li><strong>${escapeHtml(r.title)}</strong>`;
      if (r.description) reqHtml += ` - ${escapeHtml(r.description)}`;
      if (r.file_url) {
        const signedPath = /^https?:\/\//i.test(r.file_url)
          ? r.file_url
          : `${base}${signFilePath(r.file_url, 30 * 24 * 3600)}`;
        const link = safeHttpUrl(signedPath);
        if (link) {
          reqHtml += ` <a href="${escapeHtml(link)}">Download ${escapeHtml(r.file_name || r.title)}</a>`;
        }
      }
      const ext = safeHttpUrl(r.external_link);
      if (ext) reqHtml += ` <a href="${escapeHtml(ext)}">Open link</a>`;
      reqHtml += '</li>';
    }

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #25D366;">Your Requirements & Information</h2>
        <p>Dear ${escapeHtml(name || 'Valued Customer')},</p>
        <p>Thank you for your interest. Please find the requested information below:</p>
        <ul>${reqHtml}</ul>
        <p>If you have any questions, please don't hesitate to reach out.</p>
        <br>
        <p>Best regards,<br>${escapeHtml(businessName)} Team</p>
      </div>
    `;
    return this.sendEmail(to, `Requirements & Information - ${businessName}`, html);
  }

  async sendFollowUpEmail(to: string, name: string, businessName: string, message: string): Promise<any> {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #25D366;">Follow-up from ${escapeHtml(businessName)}</h2>
        <p>Dear ${escapeHtml(name || 'Valued Customer')},</p>
        <p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>
        <p>If you have any questions, please reply to this email or message us on WhatsApp.</p>
        <br>
        <p>Best regards,<br>${escapeHtml(businessName)} Team</p>
      </div>
    `;
    return this.sendEmail(to, `Follow-up - ${businessName}`, html);
  }
}

export async function getEmailService(tenantId: string): Promise<EmailService | null> {
  const settings = await getTenantSettings(tenantId);
  if (!settings) return null;

  const authType = settings.email_auth_type || 'smtp';
  if (authType === 'google' || authType === 'microsoft') {
    if (!settings.email_oauth_refresh_token) return null;
    try {
      const accessToken = await refreshOAuthAccessToken(authType as EmailOAuthProvider, settings.email_oauth_refresh_token);
      return new EmailService(settings, accessToken);
    } catch (err: any) {
      console.error('Email OAuth token refresh failed:', err?.response?.data?.error_description || err?.message || err);
      return null;
    }
  }

  if (!settings.smtp_host || !settings.smtp_user || !settings.smtp_password) {
    return null;
  }
  return new EmailService(settings);
}

// Platform-level sender from environment variables (SMTP_HOST/PORT/USER/PASS/FROM).
// Used for account emails such as password resets when a tenant has no mail yet.
export function getPlatformEmailService(): EmailService | null {
  const host = process.env.SMTP_HOST || '';
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASSWORD || '';
  if (!host || !user || !pass) return null;
  return new EmailService({
    smtp_host: host,
    smtp_port: process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : 587,
    smtp_secure: process.env.SMTP_SECURE === 'true',
    smtp_user: user,
    smtp_password: pass,
    smtp_from_name: process.env.SMTP_FROM_NAME || 'Halo Halo',
    smtp_from_email: process.env.SMTP_FROM_EMAIL || user,
  });
}

export default EmailService;
