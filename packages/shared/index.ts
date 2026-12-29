export enum Rol { USER = 'USER', ADMIN = 'ADMIN', AUDITOR = 'AUDITOR' }

export enum EstadoTx {
  PENDING_2FA = 'PENDING_2FA',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  EXPIRED = 'EXPIRED',
  REVERSED = 'REVERSED',
}

export enum TipoCuenta { CHECKING = 'CHECKING', SAVINGS = 'SAVINGS', SYSTEM = 'SYSTEM' }

export enum EntryType { DEBIT = 'DEBIT', CREDIT = 'CREDIT' }

export const moneySchema = (str: string) => {
  if (typeof str !== 'string') return false
  return /^\d{1,9}(\.\d{1,2})?$/.test(str)
}

export const centsSchema = (n: number) => {
  return Number.isInteger(n) && n > 0
}

export const idempotencyKeySchema = (s: string) => {
  if (typeof s !== 'string') return false
  const re = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
  return re.test(s)
}