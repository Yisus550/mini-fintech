import 'dotenv/config'

import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import rateLimit from 'express-rate-limit'
import { errorHandler, notFound } from './src/middleware/error.js'
import authRoutes from './src/routes/auth.js'
import accountRoutes from './src/routes/accounts.js'
import transferRoutes from './src/routes/transfers.js'
import adminRoutes from './src/routes/admin.js'

const app = express()

// --- Middleware global ---
app.use(helmet())
app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }))
app.use(express.json({ limit: '1mb' }))

// Rate limiter global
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

// --- 404 y error handler ---
app.use(notFound)
app.use(errorHandler)

const PORT = process.env.PORT || 4000
app.listen(PORT, () => {
  console.log(`🟢 API Mini-Fintech running on port ${PORT}`)
  console.log(`📍 DB connected via: ${process.env.DB_URI}`)
})