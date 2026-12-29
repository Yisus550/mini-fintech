// @ts-nocheck
'use strict'

// Dependencias Node.js
const express = require('express')
const helmet = require('helmet')
const cors = require('cors')
const rateLimit = require('express-rate-limit')
const { errorHandler, notFound } = require('./middleware/error.js')
const authRoutes = require('./routes/auth.js')
const accountRoutes = require('./routes/accounts.js')
const transferRoutes = require('./routes/transfers.js')
const adminRoutes = require('./routes/admin.js')

const app = express()

// --- Middleware global ---
app.use(helmet())
app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }))

// Parse JSON body (limit 1MB)
app.use(express.json({ limit: '1mb' }))

// Rate limiter global: 100 requests por 15 minutos, headers standards
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false
})
app.use(globalLimiter)

// --- Rutas API v1 ---
app.use('/api/v1/auth', authRoutes)
app.use('/api/v1/accounts', accountRoutes)
app.use('/api/v1/transfers', transferRoutes)
app.use('/api/v1/admin', adminRoutes)

// --- Página de health check ---
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() })
})

// --- 404 y error handler ---
app.use(notFound)
app.use(errorHandler)

const PORT = process.env.PORT || 4000
app.listen(PORT, () => {
  console.log(`🟢 API Mini-Fintech running on port ${PORT}`)
  console.log(`📍 DB connected via: ${process.env.DB_URI || 'postgres://postgres:pass123@localhost:15432/fintech'}`)
})