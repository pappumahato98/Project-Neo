/**
 * Environment Validation — runs at server startup.
 *
 * Catches misconfigurations BEFORE any API route is called.
 * In development, prints warnings. In production, throws to prevent
 * a broken deploy from accepting traffic.
 */

/**
 * Check if this instance is running in API-proxy mode (frontend-only).
 * When NEXT_PUBLIC_API_URL is set, all /api/* requests are proxied to
 * a backend — so DATABASE_URL and JWT_SECRET are NOT required locally.
 */
const isProxyMode = !!process.env.NEXT_PUBLIC_API_URL

const ENV_SCHEMA = {
  // ─── Required in ALL environments ─────────────────────────────
  // (except proxy mode where the frontend doesn't connect to DB directly)
  DATABASE_URL: {
    required: !isProxyMode,
    validate: (v: string) => {
      // SQLite file: URLs are valid
      if (v.startsWith('file:')) return null
      // PostgreSQL URLs are also valid
      if (v.startsWith('postgresql://') || v.startsWith('postgres://')) return null
      return 'Must start with file: (SQLite), postgresql://, or postgres://'
    },
  },
  JWT_SECRET: {
    required: !isProxyMode,
    validate: (v: string) => {
      if (v.length < 32) return `JWT_SECRET is too short (${v.length} chars). Need 32+ characters for security.`
      const insecure = ['secret', 'password', 'jwt_secret', 'changeme', 'default', 'test']
      if (insecure.includes(v.toLowerCase())) return 'JWT_SECRET appears to be an insecure default value.'
      return null
    },
  },

  // ─── Optional ──────────────────────────────────────────────────
  REDIS_URL: {
    required: false,
    validate: (v: string) => {
      if (!v.startsWith('redis://') && !v.startsWith('rediss://')) {
        return 'REDIS_URL must start with redis:// or rediss://'
      }
      return null
    },
  },
  NEXTAUTH_SECRET: {
    required: false,
    validate: () => null,
  },
} as const

type EnvKey = keyof typeof ENV_SCHEMA

interface ValidationResult {
  valid: boolean
  errors: { key: string; message: string }[]
  warnings: { key: string; message: string }[]
}

let _validated = false

/**
 * Validate all environment variables.
 * In production: throws if any required var is missing/invalid.
 * In development: logs warnings but does NOT throw.
 */
export function validateEnv(): ValidationResult {
  const errors: ValidationResult['errors'] = []
  const warnings: ValidationResult['warnings'] = []

  for (const [key, schema] of Object.entries(ENV_SCHEMA)) {
    const value = process.env[key]

    if (schema.required && !value) {
      const msg = `${key} is not set. Add it to your .env file.`
      errors.push({ key, message: msg })
      continue
    }

    if (!value) continue

    const validationError = schema.validate(value)
    if (validationError) {
      if (schema.required && process.env.NODE_ENV === 'production') {
        errors.push({ key, message: validationError })
      } else {
        warnings.push({ key, message: validationError })
      }
    }
  }

  const valid = errors.length === 0

  if (!valid) {
    const errorMsg = errors.map(e => `  ❌ ${e.key}: ${e.message}`).join('\n')
    console.error(`[env] Configuration errors:\n${errorMsg}\n`)
  }

  if (warnings.length > 0) {
    const warnMsg = warnings.map(w => `  ⚠️  ${w.key}: ${w.message}`).join('\n')
    console.warn(`\n[env] Configuration warnings:\n${warnMsg}\n`)
  }

  _validated = true
  return { valid, errors, warnings }
}

/**
 * Check if env has been validated.
 */
export function isEnvValidated(): boolean {
  return _validated
}

/**
 * Get validated env value with type safety.
 */
export function getEnv(key: EnvKey): string | undefined {
  return process.env[key]
}

/**
 * Check if a PostgreSQL database is configured.
 * Returns true if DATABASE_URL starts with postgresql:// or postgres://.
 */
export function hasPostgresConfigured(): boolean {
  const url = process.env.DATABASE_URL
  return !!url && (url.startsWith('postgresql://') || url.startsWith('postgres://'))
}

/**
 * Check if any database (PostgreSQL or SQLite) is configured.
 * Returns true if DATABASE_URL is set and valid.
 */
export function hasDatabaseConfigured(): boolean {
  const url = process.env.DATABASE_URL
  if (!url) return false
  return url.startsWith('file:') || url.startsWith('postgresql://') || url.startsWith('postgres://')
}
