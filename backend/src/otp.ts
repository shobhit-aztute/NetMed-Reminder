import twilio from 'twilio';
import type { Config } from './config.js';
import { AppError } from './errors.js';

export interface OtpProvider {
  send(phone: string): Promise<void>;
  check(phone: string, code: string): Promise<boolean>;
}

/** Twilio Verify creates, sends, expires and checks the codes, so none are stored here. */
class TwilioOtp implements OtpProvider {
  private readonly service;

  constructor(sid: string, token: string, serviceSid: string) {
    this.service = twilio(sid, token).verify.v2.services(serviceSid);
  }

  async send(phone: string): Promise<void> {
    try {
      await this.service.verifications.create({ to: phone, channel: 'sms' });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 429) throw new AppError(429, 'too_many_codes', 'Too many codes were requested. Try again in 10 minutes.');
      if (status === 400) throw new AppError(400, 'bad_phone', 'We could not send a code to this number. Check it and try again.');
      throw error;
    }
  }

  async check(phone: string, code: string): Promise<boolean> {
    try {
      const result = await this.service.verificationChecks.create({ to: phone, code });
      return result.status === 'approved';
    } catch (error) {
      const status = (error as { status?: number }).status;
      // 404: the code expired, was already used, or was never sent.
      if (status === 404) return false;
      if (status === 429) throw new AppError(429, 'too_many_attempts', 'Too many attempts. Request a new code in 10 minutes.');
      throw error;
    }
  }
}

/** For local development: sends nothing and accepts one fixed code. */
export class DevOtp implements OtpProvider {
  constructor(private readonly code: string) {}
  async send(): Promise<void> {
    console.log(`[dev] No SMS sent. Log in with the code ${this.code}`);
  }
  async check(_phone: string, code: string): Promise<boolean> {
    return code === this.code;
  }
}

export function createOtp(config: Config): OtpProvider {
  return config.OTP_PROVIDER === 'dev'
    ? new DevOtp(config.DEV_OTP_CODE)
    : new TwilioOtp(config.TWILIO_ACCOUNT_SID!, config.TWILIO_AUTH_TOKEN!, config.TWILIO_VERIFY_SERVICE_SID!);
}
