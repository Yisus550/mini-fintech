import { db } from '../lib/db.js'
import { moneySchema } from "../../../../packages/shared/index.ts"

// Límites por defecto
const PER_TX_LIMIT_CENTS = 5000000 // $50,000.00 MXN
const DAILY_LIMIT_CENTS = 10000000 // $100,000.00 MXN

// Validar y parsear monto string a cents (BIGINT)
const parseAmountCents = (amountStr: string) => {
  const parsed = moneySchema(amountStr)
  const parts = parsed.split('.')
  const intPart = parseInt(parts[0], 10) || 0
  const decPart = parts.length > 1 ? parts[1].padStart(2, '0') : '00'
  const totalCents = intPart * 100 + parseInt(decPart, 10)
  if (totalCents <= 0) throw new Error('Monto debe ser >= 1 centavo')
  if (totalCents > PER_TX_LIMIT_CENTS) throw new Error(`Monto excede límite por transacción`)
  return totalCents
}

// Ejecutar transferencia en transacción PostgreSQL atómica
export const executeTransfer = async ({
  sourceId,
  targetId,
  amountCents,
  userId,
  idempotencyKey,
}: {
  sourceId: string
  targetId: string
  amountCents: number
  userId: string
  idempotencyKey: string
}) => {
  // 1. SELECT ... FOR UPDATE ordenado ASC por account_id (anti deadlock)
  const { rows: accounts } = await db.query(
    `SELECT id, account_number, tipo, status, balance_cents, held_cents, available_cents FROM accounts WHERE id IN ($1, $2) ORDER BY id ASC FOR UPDATE`,
    [sourceId, targetId]
  )

  const source = accounts.find((a: any) => a.id === sourceId)
  const target = accounts.find((a: any) => a.id === targetId)

  if (!source || !target) throw new Error('Cuenta no encontrada')
  if (source.id === target.id) throw new Error('Origen y destino son la misma cuenta')

  // 2. Ambas ACTIVE
  if (source.status !== 'ACTIVE') throw new Error('Cuenta origen no ACTIVE')
  if (target.status !== 'ACTIVE') throw new Error('Cuenta destino no ACTIVE')

  // 3. Fondos suficientes: available_cents >= amountCents
  const available = Number(source.available_cents)
  if (available < amountCents) throw new Error('Saldo insuficiente')

  // 4. Límite por transacción (ya validado en parseAmountCents)
  if (amountCents > PER_TX_LIMIT_CENTS) throw new Error('Monto excede límite por transacción')

  // 5. Límite diario (suma COMPLETED + PENDING_2FA vigente UTC hoy)
  const now = new Date()
  const startOfDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0))
  const { rows: daily } = await db.query(
    `SELECT COALESCE(SUM(amount_cents), 0) as total FROM transactions WHERE source_account_id = $1 AND status IN ('COMPLETED', 'PENDING_2FA') AND expires_at_utc > now AND created_at_utc >= $2`,
    [sourceId, startOfDay]
  )
  const todaySent = Number(daily[0].total)
  if (todaySent + amountCents > DAILY_LIMIT_CENTS) {
    throw new Error('Límite diario excedido')
  }

  // 6. Idempotency check
  const { rows: existing } = await db.query(
    'SELECT * FROM idempotency_keys WHERE user_id = $1 AND key = $2',
    [userId, idempotencyKey]
  )
  if (existing.length > 0) {
    return {
      status: 200,
      body: { transaction_id: existing[0].response_body, status: 'already_done' },
      idempotent: true,
    }
  }

  // 7. Crear transacción
  const status = amountCents <= 2500000 ? 'COMPLETED' : 'PENDING_2FA'
  const expiresAt = status === 'PENDING_2FA' ? new Date(Date.now() + 5 * 60 * 1000) : null
  const completedAt = status === 'COMPLETED' ? new Date() : null

  const { rows: newTx } = await db.query(
    `INSERT INTO transactions (type, status, source_account_id, target_account_id, amount_cents, otp_attempts, expires_at_utc, completed_at_utc, created_at_utc) VALUES ('TRANSFER', $1, $2, $3, $4, 0, $5, $6, now()) RETURNING *`,
    [status, sourceId, targetId, amountCents, expiresAt, completedAt]
  )

  // 8. Actualizar saldos: source - amount, target + amount
  const newSourceBalance = Number(source.balance_cents) - amountCents
  const newSourceAvailable = newSourceBalance - Number(source.held_cents)

  const newTargetBalance = Number(target.balance_cents) + amountCents
  const newTargetAvailable = newTargetBalance - Number(target.held_cents)

  await db.query(
    'UPDATE accounts SET balance_cents = $1, available_cents = $3 WHERE id = $2',
    [newSourceBalance, source.id, newSourceAvailable]
  )
  await db.query(
    'UPDATE accounts SET balance_cents = $1, available_cents = $3 WHERE id = $4',
    [newTargetBalance, target.id, newTargetAvailable]
  )

  // 9. Crear ledger entries (doble partida)
  await db.query(
    `INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount_cents, created_at_utc) VALUES ($1, $2, 'DEBIT', $3, now()), INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount_cents, created_at_utc) VALUES ($1, $4, 'CREDIT', $5, now())`,
    [newTx[0].id, source.id, -amountCents, target.id, amountCents]
  )

  // 10. Registrar idempotency key
  await db.query(
    `INSERT INTO idempotency_keys (user_id, key, request_hash, response_status, response_body, expires_at_utc) VALUES ($1, $2, $3, $4, $5, now() + interval '24 hours')`,
    [userId, idempotencyKey, '', 201, JSON.stringify({ transaction_id: newTx[0].id, status: newTx[0].status })]
  )

  return {
    status: 201,
    body: { transaction_id: newTx[0].id, status: newTx[0].status, amount_cents: newTx[0].amount_cents },
    idempotent: false,
  }
}