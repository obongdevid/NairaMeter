import {
  BadGatewayException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';

const BASE_URL = 'https://api.paystack.co';

export interface PaystackVerifyData {
  status: string; // 'success' | 'failed' | 'abandoned' | ...
  reference: string;
  amount: number; // kobo
  currency: string;
  metadata?: { userId?: string } | null;
}

@Injectable()
export class PaystackService {
  private readonly logger = new Logger(PaystackService.name);
  private readonly secret: string;

  constructor(config: ConfigService) {
    this.secret = config.getOrThrow<string>('PAYSTACK_SEC_KEY');
  }

  async initialize(params: {
    email: string;
    amountKobo: number;
    reference: string;
    callbackUrl: string;
    userId: string;
  }): Promise<{ authorizationUrl: string; accessCode: string }> {
    const res = await this.request<{
      authorization_url: string;
      access_code: string;
    }>('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify({
        email: params.email,
        amount: params.amountKobo,
        currency: 'NGN',
        reference: params.reference,
        callback_url: params.callbackUrl,
        metadata: { userId: params.userId },
      }),
    });
    return {
      authorizationUrl: res.authorization_url,
      accessCode: res.access_code,
    };
  }

  verify(reference: string): Promise<PaystackVerifyData> {
    return this.request<PaystackVerifyData>(
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );
  }

  /** Paystack signs the raw webhook body with HMAC-SHA512 using the secret key. */
  assertValidSignature(rawBody: Buffer | undefined, signature?: string) {
    if (!rawBody || !signature) throw new UnauthorizedException();
    const expected = createHmac('sha512', this.secret).update(rawBody).digest();
    const given = Buffer.from(signature, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException('Invalid signature');
    }
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(BASE_URL + path, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.secret}`,
          'Content-Type': 'application/json',
        },
      });
    } catch (err) {
      this.logger.error(`Paystack unreachable: ${(err as Error).message}`);
      throw new BadGatewayException('Payment provider unreachable');
    }
    const json = (await res.json().catch(() => null)) as {
      status?: boolean;
      message?: string;
      data?: T;
    } | null;
    if (!res.ok || !json?.status || !json.data) {
      this.logger.error(`Paystack ${path} failed: ${json?.message ?? res.status}`);
      throw new BadGatewayException(json?.message ?? 'Payment provider error');
    }
    return json.data;
  }
}
