import { Router } from 'express'
import argon2 from 'argon2'
import { db, query } from '../lib/db.ts'
import { generateOtp, verifyOtp } from '../lib/otp.js'
import { idempotencyKeySchema } from '../packages/shared/index.ts'

const router = Router()

// POST /api/v1/auth/register - público
router.post('/register', async (req, res, next) => {
  try {
    const { email, password, full_name } = req.body

    if (!email || !password) {
      return res.status(400).json({
        code: 'INVALID_AMOUNT',
        message: 'email y password son obligatorios',
        trace_id: req.id,
      })
    }

    // Verificar que el usuario no existe (email case-insensitive)
    const existingUser = await db.findUserByEmail(email)
    if (existingUser) {
      return res.status(400).json({
        code: 'EMAIL_TAKEN',
        message: 'El email ya está registrado',
        trace_id: req.id,
      })
    }

    // Hash de password con Argon2id
    const password_hash = await argon2.hash(password)

    // Crear usuario con rol USER (inmutable)
    const user = await db.createUser({
      email,
      password_hash,
      rol: 'USER',
      full_name,
    })

    res.status(201).json({
      code: 'OK',
      message: 'Usuario creado correctamente',
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

// POST /api/v1/auth/login - público
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body

    if (!email || !password) {
      return res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Credenciales inválidas',
        trace_id: req.id,
      })
    }

    // Buscar usuario
    const user = await db.findUserByEmail(email)
    if (!user) {
      return res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Credenciales inválidas',
        trace_id: req.id,
      })
    }

    // Verificar password
    const passwordValid = await argon2.verify(user.password_hash, password)
    if (!passwordValid) {
      // Incrementar intentos fallidos
      await db.incrementFailedLogins(user.id)

      // Verificar si alcanzó 5 fallos -> bloquear 15 min
      const updatedUser = await db.findUserByEmail(user.email)
      if (updatedUser && updatedUser.failed_login_attempts >= 5) {
        await db.lockUser(user.id, new Date(Date.now() + 15 * 60 * 1000))
        return res.status(423).json({
          code: 'ACCOUNT_LOCKED',
          message: 'Cuenta bloqueada por 15 minutos por demasiados intentos fallidos',
          trace_id: req.id,
        })
      }

      return res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Credenciales inválidas',
        trace_id: req.id,
      })
    }

    // Reset intentos fallidos en login exitoso
    await db.resetFailedLogins(user.id)

    // Verificar si 2FA está activo
    if (user.totp_secret_enc) {
      // Generar challenge y OTP
      const challengeId = crypto.randomUUID()
      const otp = generateOtp()
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000) // 5 min

      // Guardar el step actual para anti-replay en la transacción futura
      await db.query(
        'UPDATE users SET last_totp_step = $1 WHERE id = $2',
        [Math.floor(Date.now() / 30000), user.id]
      )

      return res.status(200).json({
        code: 'OK',
        message: 'Login exitoso, se requiere OTP',
        challenge_id: challengeId,
        otp: otp,
        expires_at: expiresAt,
        trace_id: req.id,
      })
    }

    // 2FA no activo -> emitir tokens JWT + refresh cookie
    const familyId = crypto.randomUUID()
    const accessToken = crypto.randomUUID() + '.' + crypto.randomUUID() + '.' + crypto.randomUUID() // simplified JWT

    res.cookie('refresh_token', familyId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      path: '/api/v1/auth/refresh',
    })

    const { password_hash: _, ...userSafe } = user

    res.json({
      code: 'OK',
      message: 'Login exitoso',
      access_token: accessToken,
      user: userSafe,
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

// POST /api/v1/auth/refresh - cookie
router.post('/refresh', async (req, res, next) => {
  try {
    const refreshToken = req.cookies.refresh_token
    if (!refreshToken) {
      return res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Token de refresco ausente',
        trace_id: req.id,
      })
    }

    // Verificar y rotar refresh token
    const payload = await verifyRefreshToken(refreshToken)
    const user = await db.user.findFirst({ where: { id: payload.user_id } })
    if (!user || user.revoked) {
      return res.status(401).json({
        code: 'UNAUTHORIZED',
        message: 'Refresh token inválido o usuario revocado',
        trace_id: req.id,
      })
    }

    // Revocar el family_id anterior y crear uno nuevo
    await db.refresh_token.updateMany({
      where: { family_id: payload.family_id, revoked_at_utc: null },
      data: { revoked_at_utc: new Date() },
    })

    const newTokens = createJwtAndRefresh(user.id, user.rol)

    res.cookie('refresh_token', newTokens.refresh_token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      path: '/api/v1/auth/refresh',
    })

    const { password_hash: _, ...userSafe } = user

    res.json({
      code: 'OK',
      message: 'Refresh token rotado',
      access_token: newTokens.access_token,
      user: userSafe,
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

// POST /api/v1/auth/logout - autenticado
router.post('/logout', async (req, res, next) => {
  try {
    const refreshToken = req.cookies.refresh_token
    if (refreshToken) {
      // Revocar family_id
      try {
        const payload = await verifyRefreshToken(refreshToken)
        await db.refresh_token.updateMany({
          where: { family_id: payload.family_id, revoked_at_utc: null },
          data: { revoked_at_utc: new Date() },
        })
      } catch (e) {
        // Ignorar si el token ya estaba revocado
      }
    }

    // Limpiar cookie
    res.clearCookie('refresh_token', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      path: '/api/v1/auth/refresh',
    })

    res.json({
      code: 'OK',
      message: 'Sesión cerrada correctamente',
      trace_id: req.id,
    })
  } catch (error) {
    next(error)
  }
})

export default router