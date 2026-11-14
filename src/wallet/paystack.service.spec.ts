import { UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'crypto';
import { PaystackService } from './paystack.service';

const SECRET = 'sk_test_dummy';
const service = new PaystackService({ getOrThrow: () => SECRET } as never);
const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'r1' } }));
const sign = (b: Buffer, key = SECRET) => createHmac('sha512', key).update(b).digest('hex');

describe('Paystack webhook signature', () => {
  it('accepts a correctly signed body', () => {
    expect(() => service.assertValidSignature(body, sign(body))).not.toThrow();
  });

  it('rejects a wrong signature, a tampered body, and missing parts', () => {
    expect(() => service.assertValidSignature(body, sign(body, 'other'))).toThrow(UnauthorizedException);
    expect(() => service.assertValidSignature(Buffer.from('{}'), sign(body))).toThrow(UnauthorizedException);
    expect(() => service.assertValidSignature(body, undefined)).toThrow(UnauthorizedException);
    expect(() => service.assertValidSignature(undefined, sign(body))).toThrow(UnauthorizedException);
    expect(() => service.assertValidSignature(body, 'zz')).toThrow(UnauthorizedException);
  });
});
