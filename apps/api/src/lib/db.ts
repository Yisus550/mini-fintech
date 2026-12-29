// @ts-nocheck
import { Pool } from 'pg'
import dotenv from 'dotenv'
import { Rol, EstadoTx, TipoCuenta, EntryType, idempotencyKeySchema, moneySchema } from '../../packages/shared/index.ts'
dotenv.config()

const connectionString = process.env.DB_URI || 'postgres://postgres:pass123@localhost:15432/fintech'
const pool = new Pool({ connectionString })

export const query = async (text: string, params?: any[]): Promise<{ rows: any[]; command: string }> => pool.query(text, params)
export const close = async () => {
  await pool.end()
}

// Users
export const findUserByEmail = async (email: string) => {
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email])
  return rows[0]
}

export const createUser = async (data: { email: string; password_hash: string; rol: string; full_name?: string }) => {
  const { rows: [user] } = await pool.query(
    `INSERT INTO users (email, password_hash, rol, full_name, failed_login_attempts, locked_until_utc, token_version, created_at_utc) VALUES ($1, $2, $3, $4, $5, $6, $7, now()) RETURNING *`,
    [data.email, data.password_hash, data.rol, data.full_name || null, 0, null, 1]
  )
  return rows[0]
}

// ... rest of the functions using the imported types ...

export const db = { query, close, findUserByEmail, createUser, incrementFailedLogins, resetFailedLogins, lockUser, updateUserTokenVersion, findAccountById, findAccountByNumber, findAccountsByOwner, createSystemAccount, updateAccountBalance, createTransaction, findTransactionById, updateTransactionStatus, createLedgerEntry, findIdempotencyKey, createIdempotencyKey, createAuditLog, checkAccountCanDebit, getDailyOutgoingSum, getRolEnum, getEstadoTxEnum, getTipoCuentaEnum, getEntryTypeEnum }
