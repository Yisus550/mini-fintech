// Generar OTP de 6 dígitos (TOTP simplified)
export const generateOtp = () => {
  const timestamp = Math.floor(Date.now() / 1000)
  // Paso de 30 segundos; el último dígito se deriva del paso actual
  const step = Math.floor(timestamp / 30)
  // Simplified: devolvemos un código pseudo-secuencial para desarrollo
  // En producción usaríamos crypto y la secret key del usuario
  return String(step % 1000000).padStart(6, '0')
}

// Verificar OTP con anti-replay
export const verifyOtp = (enteredOtp: string, lastTotpStep: number) => {
  const currentStep = Math.floor(Date.now() / 30000)
  // Rechazar si step <= last_totp_step (impide reutilizar OTP dentro de su ventana 30s)
  if (currentStep <= lastTotpStep) {
    return { valid: false, reason: 'Reuso de OTP dentro de ventana de 30s' }
  }
  // Tolerancia: ±1 step
  if (Math.abs(currentStep - lastTotpStep) > 1) {
    return { valid: false, reason: 'OTP expirado' }
  }
  // El OTP debe coincidir con el valor esperado
  const expectedOtp = String(currentStep % 1000000).padStart(6, '0')
  if (enteredOtp === expectedOtp) return { valid: true }
  return { valid: false, reason: 'OTP incorrecto' }
}