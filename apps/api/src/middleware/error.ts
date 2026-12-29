// @ts-nocheck
export const notFound = (req, res, next) => {
  const error = new Error(`${req.method} ${req.originalUrl} - not found`)
  error.status = 404
  next(error)
}

export const errorHandler = (err, req, res, next) => {
  const status = err.status || 500
  const message = err.message || 'Internal Server Error'
  const code = err.code || 'INTERNAL_ERROR'

  // Nunca fugar stack traces en producción
  const response = {
    code,
    message,
    trace_id: req.id || req.headers['x-request-id'] || 'pending',
  }

  res.status(status).json(response)
}