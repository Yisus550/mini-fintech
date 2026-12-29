import { Router } from 'express'
import { parseAmountCents, executeTransfer } from '../services/transfer.service.js'
import { verifyOtp } from '../lib/otp.js'
import { idempotencyKeySchema } from '../../packages/shared/index.ts'
import { db } from '../lib/db.ts'

const router = Router()

// POST /api/v1/transfers - Header Idempotency-Key obligatorio
router.post('/', async (req: any, res: any, next) => {
  try {
    const { idempotencyKey } = req.headers['idempotency-key'] || {}
    const { source_account_id, target_account_id, amount } = req.body

    // Validar key idempotencia
    const keyResult = idempotencyKeySchema(idempotencyKey)
    if (!keyResult) {
      return res.status(400).json({
        code: 'INVALID_AMOUNT',
        message: 'Idempotency-Key es obligatorio y debe ser UUID v4',
        trace_id: req.id,
      })
    }

    // Parsear monto a cents
    const amountCents = parseAmountCents(amount)

    // Ejecutar transferencia (atómica, idempotente)
    const result = await executeTransfer({
      sourceId: source_account_id,
      targetId: target_account_id,
      amountCents,
      userId: req.userId,
      idempotencyKey: keyResult,
    })

    if (result.idempotent) {
      // Devolver respuesta original exacto
      return res.status(result.status).json({
        code: 'OK',
        data: result.body,
        trace_id: req.id,
      })
    }

    res.status(result.status).json({
      code: 'OK',
      data: result.body,
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

// POST /api/v1/transfers/:id/confirm-2fa - Confirma PENDING_2FA con OTP
router.post('/:id/confirm-2fa', async (req: any, res: any, next) => {
  try {
    const { id: txId } = req.params
    const { otpCode } = req.body

    // Buscar la transacción
    const tx = await db.findTransactionById(txId)
    if (!tx || tx.status !== 'PENDING_2FA') {
      return res.status(404).json({
        code: 'INVALID_OTP',
        message: 'Transacción no encontrada o no está en estado PENDING_2FA',
        trace_id: req.id,
      })
    }

    // Verificar OTP con anti-replay
    const otpResult = verifyOtp(otpCode, tx.last_totp_step || 0)
    if (!otpResult.valid) {
      // Incrementar intentos OTP
      await db.query(
        'UPDATE transactions SET otp_attempts = otp_attempts + 1 WHERE id = $1',
        [txId]
      )

      if (tx.otp_attempts >= 2) { // 3 intentos máximos (0, 1, 2 -> 3 fallos)
        await db.query(
          'UPDATE transactions SET status = \'FAILED\', failure_reason = \'OTP_MAX_ATTEMPTS\' WHERE id = $1',
          [txId]
        )
        return res.status(409).json({
          code: 'INVALID_OTP',
          message: 'Máximo de intentos OTP alcanzado. La transacción pasó a FAILED.',
          trace_id: req.id,
        })
      }

      return res.status(409).json({
        code: 'INVALID_OTP',
        message: `OTP incorrecto o expirado. Intentos restantes: ${2 - tx.otp_attempts}`,
        trace_id: req.id,
      })
    }

    // OTP válido: actualizar la transacción a COMPLETED
    const amountCents = Number(tx.amount_cents)

    await db.query(
      'UPDATE transactions SET status = \'COMPLETED\', otp_attempts = 0, completed_at_utc = now() WHERE id = $1',
      [txId]
    )

    // Actualizar saldos: liberar held y actualizar available
    const sourceAvailable = Number(tx.source_account_available_cents) - amountCents + amountCents // restore

    await db.query(
      'UPDATE accounts SET held_cents = 0, available_cents = $1 WHERE id = $2',
      [sourceAvailable, tx.source_account_id]
    )

    res.json({
      code: 'OK',
      message: 'Transferencia completada exitosamente',
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

export default router