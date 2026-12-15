import nodemailer from 'nodemailer';
import pool from '../db/connection';
import { getTenantSettings } from '../routes/settings';

export class EmailService {
  private transporter: nodemailer.Transporter;
  private fromName: string;
  private fromEmail: string;

  constructor(settings: any) {
    this.transporter = nodemailer.createTransport({
      host: settings.smtp_host,
      port: settings.smtp_port || 587,
      secure: settings.smtp_secure || false,
      auth: {
        user: settings.smtp_user,
        pass: settings.smtp_password,
      },
    });
    this.fromName = settings.smtp_from_name || 'Sales Team';
    this.fromEmail = settings.smtp_from_email || settings.smtp_user;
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
        <h2 style="color: #25D366;">Welcome to ${businessName}!</h2>
        <p>Dear ${name || 'Valued Customer'},</p>
        <p>Thank you for reaching out to us. We're excited to connect with you!</p>
        <p>Our team will be in touch shortly to assist you with your inquiry.</p>
        <p>If you have any questions in the meantime, feel free to reply to this email.</p>
        <br>
        <p>Best regards,<br>${businessName} Team</p>
      </div>
    `;
    return this.sendEmail(to, `Welcome to ${businessName}!`, html);
  }

  async sendRequirementsEmail(to: string, name: string, businessName: string, requirements: any[]): Promise<any> {
    let reqHtml = '';
    for (const r of requirements) {
      reqHtml += `<li><strong>${r.title}</strong> - ${r.description || ''}`;
      if (r.external_link) reqHtml += ` <a href="${r.external_link}">Link</a>`;
      reqHtml += '</li>';
    }

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #25D366;">Your Requirements & Information</h2>
        <p>Dear ${name || 'Valued Customer'},</p>
        <p>Thank you for your interest. Please find the requested information below:</p>
        <ul>${reqHtml}</ul>
        <p>If you have any questions, please don't hesitate to reach out.</p>
        <br>
        <p>Best regards,<br>${businessName} Team</p>
      </div>
    `;
    return this.sendEmail(to, `Requirements & Information - ${businessName}`, html);
  }

  async sendFollowUpEmail(to: string, name: string, businessName: string, message: string): Promise<any> {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #25D366;">Follow-up from ${businessName}</h2>
        <p>Dear ${name || 'Valued Customer'},</p>
        <p>${message}</p>
        <p>If you have any questions, please reply to this email or message us on WhatsApp.</p>
        <br>
        <p>Best regards,<br>${businessName} Team</p>
      </div>
    `;
    return this.sendEmail(to, `Follow-up - ${businessName}`, html);
  }
}

export async function getEmailService(tenantId: string): Promise<EmailService | null> {
  const settings = await getTenantSettings(tenantId);
  if (!settings || !settings.smtp_host || !settings.smtp_user) {
    return null;
  }
  return new EmailService(settings);
}

export default EmailService;
