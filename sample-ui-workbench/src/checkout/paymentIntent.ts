import { createId } from '../lib/ids'
import type { Money } from '../lib/money'

export type PaymentIntentStatus = 'requires_confirmation' | 'succeeded' | 'cancelled'

export interface PaymentIntent {
  id: string
  orderId: string
  amount: Money
  status: PaymentIntentStatus
  createdAt: string
}

export function createPaymentIntent(orderId: string, amount: Money, createdAt = new Date().toISOString()): PaymentIntent {
  return {
    id: createId('pi'),
    orderId,
    amount,
    status: 'requires_confirmation',
    createdAt,
  }
}

export function confirmPaymentIntent(intent: PaymentIntent): PaymentIntent {
  return { ...intent, status: 'succeeded' }
}
