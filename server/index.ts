import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { ClawDatabase } from './db.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
// Works both when running directly from server/index.ts (dev) and dist-server/server/index.js (prod)
const ROOT_DIR =
  path.basename(path.resolve(__dirname, '..')) === 'dist-server'
    ? path.resolve(__dirname, '..', '..')
    : path.resolve(__dirname, '..')

const DIST_DIR = path.join(ROOT_DIR, 'dist')
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT_DIR, 'data')
const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, 'claw.db')
const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(DATA_DIR, 'uploads')
const LEGACY_STORE_PATH = path.join(DATA_DIR, 'store.json')

const PORT = Number(process.env.PORT || 3000)
const ENV_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD?.trim() || ''
const IS_PRODUCTION = process.env.NODE_ENV === 'production'
// Production disables the demo account by default; only enabled in dev/preview unless explicitly overridden.
const SEED_DEMO_USER =
  process.env.DISABLE_DEMO_USER === '1'
    ? false
    : process.env.ENABLE_DEMO_USER === '1'
      ? true
      : !IS_PRODUCTION
const DEMO_USER_PASSWORD = process.env.DEMO_USER_PASSWORD?.trim() || 'demo1234'

const db = new ClawDatabase(DB_PATH, {
  envAdminPassword: ENV_ADMIN_PASSWORD,
  legacyStorePath: LEGACY_STORE_PATH,
  seedDemoUser: SEED_DEMO_USER,
  demoPassword: DEMO_USER_PASSWORD,
})

const app = createApp({ db, distDir: DIST_DIR, uploadsDir: UPLOADS_DIR })

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[birthday-claw-3d] Server listening on http://0.0.0.0:${PORT} (SQLite: ${DB_PATH})`)
  if (SEED_DEMO_USER) {
    console.log(`[birthday-claw-3d] Demo account ready: username=demo password=${DEMO_USER_PASSWORD}`)
  }
})

function shutdown() {
  server.close(() => {
    db.close()
    process.exit(0)
  })
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
