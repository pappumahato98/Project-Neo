"use strict";
/**
 * Shared secret resolution for mini-services.
 *
 * WHY THIS EXISTS: the main app resolves its JWT signing secret as
 *   1. JWT_SECRET env var (required in production, fail-closed)
 *   2. dev-only per-installation file  db/.dev-jwt-secret   (see
 *      src/lib/auth/token.ts)
 *
 * The mini-services must converge on the SAME secret, otherwise the whole
 * service mesh "seals" itself: the bus rejects browser JWT handshakes,
 * /broadcast + /metrics + /jobs + /notify all answer 401, heartbeats are
 * dropped and the Admin → Microservices dashboard shows every service as
 * degraded. A sandbox boot that regenerates .env (or spawning services with
 * a bare environment) used to desync the two sides — this module makes the
 * services resolve the secret exactly like the app, from any spawn context:
 *
 *   process.env  →  <repo-root>/.env  →  db/.dev-jwt-secret (dev only)
 *
 * Real environment variables always win (Render sets JWT_SECRET /
 * REALTIME_INTERNAL_SECRET per deployment). Never throws — a service that
 * cannot resolve a secret starts "sealed" but alive, same as before.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.serviceDir = serviceDir;
exports.resolveSharedSecrets = resolveSharedSecrets;
const fs_1 = require("fs");
const path_1 = require("path");
const DEV_SECRET_MIN_LEN = 64;
const ENV_SECRET_MIN_LEN = 16;
const PLACEHOLDER_SECRET = 'change-me-to-a-long-random-secret-in-production';
/** Directories to search from: the module's own dir first, then cwd. */
function candidateStartDirs() {
    const dirs = [];
    if (typeof __dirname === 'string' && __dirname)
        dirs.push(__dirname);
    const cwd = process.cwd();
    if (cwd && !dirs.includes(cwd))
        dirs.push(cwd);
    return dirs;
}
/**
 * The repo root is the directory that contains both `package.json` and the
 * `mini-services/` folder. Search up to 6 levels from each candidate so it
 * works from mini-services/<svc>/ (bun dev), mini-services/_shared/ and the
 * repo root itself (compiled sidecars on Render start with cwd = repo root).
 */
function findRepoRoot() {
    for (const start of candidateStartDirs()) {
        let dir = start;
        for (let i = 0; i < 6; i++) {
            if ((0, fs_1.existsSync)((0, path_1.join)(dir, 'mini-services')) && (0, fs_1.existsSync)((0, path_1.join)(dir, 'package.json')))
                return dir;
            const parent = (0, path_1.dirname)(dir);
            if (parent === dir)
                break;
            dir = parent;
        }
    }
    return null;
}
/** Apply KEY=VALUE pairs from an .env file. Existing env vars always win. */
function applyEnvFile(envPath) {
    let raw;
    try {
        raw = (0, fs_1.readFileSync)(envPath, 'utf8');
    }
    catch {
        return; // unreadable — ignore
    }
    for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#'))
            continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0)
            continue;
        const key = trimmed.slice(0, eq).trim();
        const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        const current = process.env[key];
        if (current === undefined || current === '')
            process.env[key] = value;
    }
}
/** The app's dev-only fallback secret (mirrors src/lib/auth/token.ts). */
function readDevJwtSecret(repoRoot) {
    if (!repoRoot || process.env.NODE_ENV === 'production')
        return '';
    try {
        const stored = (0, fs_1.readFileSync)((0, path_1.join)(repoRoot, 'db', '.dev-jwt-secret'), 'utf8').trim();
        return stored.length >= DEV_SECRET_MIN_LEN ? stored : '';
    }
    catch {
        return '';
    }
}
/**
 * Resolve a mini-service's own directory in a runtime-agnostic way.
 *
 * WHY THIS EXISTS: the ESM idiom `dirname(fileURLToPath(import.meta.url))`
 * must NEVER be used in service sources. tsc's CJS emit cannot transform
 * `import.meta` (normally a compile error — but tsconfig.build.json runs
 * with noCheck, which suppresses it and emits the token verbatim), and the
 * mere PRESENCE of `import.meta` in the emitted .js makes Node classify
 * the whole file as an ES module — so the CommonJS prologue
 * (`Object.defineProperty(exports, …)`) crashes with "exports is not
 * defined in ES module scope". That took the Notification Hub down on
 * every Render boot while the same code ran fine under bun.
 *
 * Resolution order:
 *   1. CJS `__dirname` global (compiled sidecar — always correct)
 *   2. repo root located from cwd (bun dev spawns with cwd = service dir)
 *   3. process.cwd()
 */
function serviceDir(dirName) {
    if (typeof __dirname === 'string' && __dirname) {
        // <repo>/mini-services/_shared → <repo>/mini-services/<dirName>
        const viaShared = (0, path_1.join)((0, path_1.dirname)(__dirname), dirName);
        if ((0, fs_1.existsSync)(viaShared))
            return viaShared;
    }
    const root = findRepoRoot();
    if (root) {
        const viaRoot = (0, path_1.join)(root, 'mini-services', dirName);
        if ((0, fs_1.existsSync)(viaRoot))
            return viaRoot;
    }
    return process.cwd();
}
let cached = null;
/**
 * Resolve the shared secrets once per process (module reload — e.g. bun
 * --hot — recomputes). Loads <repo-root>/.env for any keys the spawn
 * environment is missing, then falls back to the dev secret file exactly
 * like the main app does.
 */
function resolveSharedSecrets() {
    if (cached)
        return cached;
    const repoRoot = findRepoRoot();
    if (repoRoot)
        applyEnvFile((0, path_1.join)(repoRoot, '.env'));
    const envJwt = process.env.JWT_SECRET;
    const validEnvJwt = envJwt && envJwt.length >= ENV_SECRET_MIN_LEN && envJwt !== PLACEHOLDER_SECRET ? envJwt : '';
    const jwtSecret = validEnvJwt || readDevJwtSecret(repoRoot);
    const internalSecret = process.env.REALTIME_INTERNAL_SECRET || jwtSecret;
    cached = { jwtSecret, internalSecret, repoRoot };
    return cached;
}
