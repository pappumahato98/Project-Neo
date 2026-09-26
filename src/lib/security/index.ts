// 01. Authentication & 02. Authorization
export { getAuthSession, requireAuth, requireRole, getClientIp, getClientUA, checkRateLimit } from './auth-helpers'
export type { AuthUser } from './auth-helpers'

// 03. Rate Limiting
export { rateLimit, RATE_LIMITS } from './rate-limiter'
export type { RateLimitConfig, RateLimitResult } from './rate-limiter'

// 04. Input Validation
export { validateRequestBody, sanitizeString, sanitizeObject } from './input-validation'

// 05. Output Encoding
export { encodeHtml, encodeResponseData, applySecurityHeaders } from './output-encoding'

// 06. HTTPS Everywhere
export { enforceHttps, getSecureCookieOptions } from './https-everywhere'

// 07. Secret Rotation
export { getActiveSecretVersion, rotateSecretKey, getSecretRotationStatus } from './secret-rotation'

// 08. Least Privilege
export { getScopesForRole, hasScope, enforceLeastPrivilege } from './least-privilege'
export type { SecurityScope } from './least-privilege'

// 09. Idempotency Key
export { checkIdempotencyKey, saveIdempotencyResponse, getIdempotencyStats } from './idempotency'

// 10. Audit Logging
export { logSecurityEvent } from './audit'

// 11. Dependency Scans
export { runDependencyScan, getDependencyScanStatus } from './dependency-scan'

// 12. Error Hygiene
export { sanitizeError, createHygienicErrorResponse } from './error-hygiene'
