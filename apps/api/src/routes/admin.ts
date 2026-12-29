import { Router } from 'express'
import { db } from '../lib/db.ts'
import { authorizeRbac } from '../middleware/rbac.js'
import { idempotencyKeySchema } from '../../packages/shared/index.ts'

const router = Router()

// POST /api/v1/admin/deposits - TREASURY fondeo inicial
// Header Idempotency-Key + reason obligatorio
router.post('/deposits', authorizeRbac('ADMIN'), async (req: any, res: any, next) => {
  try {
    let idempotencyKey = req.headers['idempotency-key']
    if (!idempotencyKey) {
      return res.status(400).json({ code: 'INVALID_AMOUNT', message: 'Idempotency-Key obligatorio', trace_id: req.id })
    }
    const keyResult = idempotencyKeySchema(idempotencyKey)
    if (!keyResult) {
      return res.status(400).json({ code: 'INVALID_AMOUNT', message: 'Idempotency-Key debe ser UUID v4', trace_id: req.id })
    }
    const { amount, reason } = req.body
    if (!amount || !reason) return res.status(400).json({ code: 'INVALID_AMOUNT', message: 'amount y reason obligatorios', trace_id: req.id })
    const amountCents = parseInt(amount)
    if (amountCents <= 0) return res.status(400).json({ code: 'INVALID_AMOUNT', message: 'Monto > 0', trace_id: req.id })

    const { rows: [sys] } = await db.query('SELECT * FROM accounts WHERE tipo = $1', ['SYSTEM'])
    if (!sys) return res.status(404).json({ code: 'ACCOUNT_NOT_FOUND', message: 'Cuenta sistema no configurada', trace_id: req.id })

    const newBalance = Number(sys.balance_cents) + amountCents
    await db.query('UPDATE accounts SET balance_cents = $1, available_cents = $1 WHERE id = $2', [newBalance, sys.id])

    await db.query('INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount_cents, created_at_utc) VALUES ($1, $2, $3, $4, now())', [null, sys.id, 'CREDIT', amountCents])

    res.json({ code: 'OK', message: 'Depósito registrado', trace_id: req.id })
  } catch (error) {
    next(error)
  }
})

// PATCH /api/v1/admin/accounts/:id/status - Cambiar estado cuenta
router.patch('/accounts/:id/status', authorizeRbac('ADMIN'), async (req: any, res: any, next) => {
  try {
    const { id } = req.params
    let { status, reason } = req.body
    if (!status || !['ACTIVE', 'FROZEN', 'CLOSED'].includes(status)) return res.status(400).json({ code: 'INVALID_AMOUNT', message: 'Estado inválido', trace_id: req.id })
    if (status === 'CLOSED') {
      const { rows: [acct] } = await db.query('SELECT balance_cents, held_cents FROM accounts WHERE id = $1', [id])
      if (Number(acct.balance_cents) !== 0) return res.status(409).json({ code: 'ACCOUNT_CLOSED', message: 'balance must be 0', trace_id: req.id })
      if (Number(acct.held_cents) !== 0) return res.status(409).json({ code: 'ACCOUNT_CLOSED', message: 'held_cents must be 0', trace_id: req.id })
    }
    await db.query('UPDATE accounts SET status = $1, reason = $2 WHERE id = $3', [status, reason, id])
    res.json({ code: 'OK', message: 'Estado actualizado', trace_id: req.id })
  } catch (error) {
    next(error)
  }
})

// POST /api/v1/admin/transactions/:id/reverse - Revertir transacción COMPLETED
router.post('/transactions/:id/reverse', authorizeRbac('ADMIN'), async (req: any, res: any, next) => {
  try {
    const { id: txId } = req.params
    let { reason } = req.body
    if (!reason) return res.status(400).json({ code: 'INVALID_AMOUNT', message: 'Reason obligatorio (10-200 chars)', trace_id: req.id })

    const { rows: [orig] } = await db.query('SELECT * FROM transactions WHERE id = $1 AND status = $2', [txId, 'COMPLETED'])
    if (!orig) return res.status(404).json({ code: 'ALREADY_REVERSED', message: 'Tx no COMPLETED o no existe', trace_id: req.id })

    // Prohibido si ya tiene reverso
    const { rows: [rev] } = await db.query('SELECT * FROM transactions WHERE reversed_tx_id = $1', [txId])
    if (rev) return res.status(409).json({ code: 'ALREADY_REVERSED', message: 'Ya tiene reverso', trace_id: req.id })

    // Prohibido si > 30 días
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    if (orig.completed_at_utc && orig.completed_at_utc < thirtyDaysAgo) return res.status(422).json({ code: 'LIMIT_EXCEEDED', message: 'Ventana 30 días expirada', trace_id: req.id })

    // Crear reverso
    const { rows: [revTx] } = await db.query('INSERT INTO transactions (type, status, source_account_id, target_account_id, amount_cents, reversed_tx_id, otp_attempts, completed_at_utc, created_at_utc) VALUES ($1, $2, $3, $4, $5, $6, 0, now(), now()) RETURNING *', ['REVERSAL', 'COMPLETED', orig.target_account_id, orig.source_account_id, orig.amount_cents, txId])

    // Asientos inversos
    await db.query('INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount_cents, created_at_utc) VALUES ($1, $2, $3, $4, now()), INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount_cents, created_at_utc) VALUES ($1, $5, $6, $7, now())', [revTx.id, orig.target_account_id, 'DEBIT', -orig.amount_cents, orig.source_account_id, 'CREDIT', orig.amount_cents])

    // Actualizar original a REVERSED
    await db.query('UPDATE transactions SET status = $1 WHERE id = $2', ['REVERSED', txId])

    res.json({ code: 'OK', message: 'Transacción revertida', trace_id: req.id })
  } catch (error) {
    next(error)
  }
})

// GET /api/v1/audit-logs - Read-only paginado (ADMIN/AUDITOR)
router.get('/audit-logs', authorizeRbac('ADMIN', 'AUDITOR'), async (req: any, res: any, next) => {
  try {
    const { rows: logs } = await db.query('SELECT id, actor_id, actor_role, action, resource_type, resource_id, reason, ip, created_at_utc FROM audit_logs ORDER BY created_at_utc DESC LIMIT 20')
    res.json({ code: 'OK', data: { logs }, trace_id: req.id })
  } catch (error) {
    next(error)
  }
})

export default router