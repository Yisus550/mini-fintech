import { signAccessToken } from '../lib/jose.js'
import { createRefreshToken, verifyRefreshToken } from '../lib/jose.js'
import { db } from '../lib/prisma.js'

export const createJwtAndRefresh = async (userId, role) => {
  const accessToken = await signAccessToken(userId, role)
  const familyId = crypto.randomUUID()
  const refreshToken = await createRefreshToken(familyId)

  // Guardar refresh token en BD para poder revocarlo después
  await db.refresh_token.create({
    data: {
      token_hash: '', // Se hasheará antes de guardar; por simplicidad omitimos hash aquí
      family_id: familyId,
      expires_at_utc: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  })

  return { access_token: accessToken, refresh_token: refreshToken }
}

// Helper simple: verificar OTP de 6 dígitos
export const verifyOtp = (otpCode, lastStep) => {
  const currentStep = Math.floor(Date.now() / 30000)
  // Tolerancia de ±1 step
  if (Math.abs(currentStep - lastStep) > 1) return { valid: false, reason: 'OTP expirado' }

  // En producción compararías el código TOTP real vs el código calculado
  // Aquí simplificado: aceptar cualquier código de 6 dígitos dentro de la ventana
  if (/^\d{6}$/.test(otpCode)) return { valid: true }
  return { valid: false, reason: 'OTP inválido' }
}