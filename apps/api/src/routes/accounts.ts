import { Router } from 'express'
import { db } from '../lib/db.ts'
import { authorizeRbac } from '../middleware/rbac.js'

const router = Router()

// GET /api/v1/accounts - lista de cuentas del usuario autenticado
router.get('/', authorizeRbac('USER'), async (req: any, res: any, next) => {
  try {
    const userId = req.userId // set by auth middleware
    const accounts = await db.findAccountsByOwner(userId)
    res.json({
      code: 'OK',
      data: { accounts },
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

// GET /api/v1/accounts/:id - detalle de cuenta (RBAC + IDOR)
router.get('/:id', authorizeRbac('USER', 'ADMIN', 'AUDITOR'), async (req: any, res: any, next) => {
  try {
    const { id } = req.params
    const userId = req.userId

    const account = await db.findAccountById(id)
    if (!account) {
      return res.status(404).json({
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Cuenta no encontrada o ajena (anti-IDOR)',
        trace_id: req.id,
      })
    }

    res.json({
      code: 'OK',
      data: { account },
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

export default router