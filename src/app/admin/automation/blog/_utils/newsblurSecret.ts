import 'server-only'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { loadKeyring, type Keyring } from '@/server/distribution/connections/crypto'

/**
 * NewsBlur 비밀번호 봉투(주인님 12-03 "평문 대신 암호화").
 * 운영자 API 키 저장소와 같은 키(DISTRIBUTION_TOKEN_KEY)·같은 방식(AES-256-GCM)으로 봉인한다.
 * 봉투는 회원 id·NewsBlur 아이디에 묶여(AAD) 다른 행으로 옮기면 열리지 않는다. 실패는 모두 null(다시 연결).
 */
const AAD_LABEL = 'autopost.blog.newsblur_password'
const AAD_VERSION = 1 as const

export type NewsblurPasswordEnvelope = { keyVersion: number; aadVersion: typeof AAD_VERSION; ciphertext: string; nonce: string; tag: string }

export const NEWSBLUR_KEY_MISSING = '서버 암호화 키(DISTRIBUTION_TOKEN_KEY)가 설정되지 않아 NewsBlur 계정을 저장하거나 읽을 수 없습니다.'
export const NEWSBLUR_RECONNECT = '저장된 NewsBlur 비밀번호를 열 수 없습니다. 계정을 다시 연결해주세요.'

function aad(userId: string, username: string, keyVersion: number): Buffer {
  return Buffer.from(JSON.stringify([AAD_LABEL, AAD_VERSION, userId, username, keyVersion]), 'utf8')
}

export function loadNewsblurKeyring(source: Readonly<Record<string, string | undefined>> = process.env): Keyring | null {
  const result = loadKeyring(source)
  return result.status === 'ok' ? result.keyring : null
}

export function sealNewsblurPassword(keyring: Keyring, userId: string, username: string, password: string): NewsblurPasswordEnvelope {
  const version = keyring.currentVersion
  const key = keyring.key(version)
  if (!key) throw new Error('current key missing')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
  cipher.setAAD(aad(userId, username, version))
  const ct = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
  return { keyVersion: version, aadVersion: AAD_VERSION, ciphertext: ct.toString('base64'), nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64') }
}

export function openNewsblurPassword(keyring: Keyring, userId: string, username: string, raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null
  const env = raw as Partial<NewsblurPasswordEnvelope>
  if (env.aadVersion !== AAD_VERSION || typeof env.keyVersion !== 'number') return null
  if (typeof env.ciphertext !== 'string' || typeof env.nonce !== 'string' || typeof env.tag !== 'string') return null
  const key = keyring.key(env.keyVersion)
  if (!key) return null
  try {
    const nonce = Buffer.from(env.nonce, 'base64')
    const tag = Buffer.from(env.tag, 'base64')
    if (nonce.length !== 12 || tag.length !== 16) return null
    const d = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 })
    d.setAAD(aad(userId, username, env.keyVersion))
    d.setAuthTag(tag)
    const value = Buffer.concat([d.update(Buffer.from(env.ciphertext, 'base64')), d.final()]).toString('utf8')
    return value.length > 0 ? value : null
  } catch {
    return null
  }
}
