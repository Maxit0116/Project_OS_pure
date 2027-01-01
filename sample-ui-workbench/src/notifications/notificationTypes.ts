export type NotificationChannel = 'email' | 'push' | 'sms'

export type NotificationKind =
  | 'order_confirmed'
  | 'order_shipped'
  | 'low_stock'
  | 'payment_failed'

export interface CustomerNotification {
  id: string
  customerId: string
  kind: NotificationKind
  channel: NotificationChannel
  title: string
  body: string
  createdAt: string
  readAt?: string
}
