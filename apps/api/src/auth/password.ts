import * as bcrypt from 'bcryptjs'
import { createHash, randomBytes } from 'node:crypto'

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10)
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash)
}

export function randomToken(bytes = 48): string {
  return randomBytes(bytes).toString('hex')
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export const ROLE_RANK: Record<string, number> = {
  viewer: 1,
  editor: 2,
  admin: 3,
  owner: 4
}

export function hasRole(role: string, required: string[]): boolean {
  const rank = ROLE_RANK[role] ?? 0
  return required.some((item) => rank >= (ROLE_RANK[item] ?? 0))
}
