import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const RUNTIME_FILE = path.join(os.homedir(), '.mentorion', 'runtime.json')

function readRuntimeApiUrl(): string | null {
  try {
    if (!fs.existsSync(RUNTIME_FILE)) return null
    const parsed = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf-8')) as { api_url?: string }
    return parsed.api_url?.trim() || null
  } catch {
    return null
  }
}

function mentorionRuntimeRegistryPlugin(): Plugin {
  return {
    name: 'mentorion-runtime-registry',
    configureServer(server) {
      server.httpServer?.once('listening', () => {
        const addr = server.httpServer?.address()
        const port = typeof addr === 'object' && addr ? addr.port : Number(process.env.VITE_PORT || 5173)
        const appUrl = `http://localhost:${port}`
        try {
          fs.mkdirSync(path.dirname(RUNTIME_FILE), { recursive: true })
          let current: Record<string, unknown> = {}
          if (fs.existsSync(RUNTIME_FILE)) {
            current = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf-8')) as Record<string, unknown>
          }
          current.app_url = appUrl
          current.updated_at = new Date().toISOString()
          fs.writeFileSync(RUNTIME_FILE, `${JSON.stringify(current, null, 2)}\n`, 'utf-8')
        } catch {
          // Non-fatal if home directory is not writable
        }
      })
    },
  }
}

/** Writes `sw.js` (src/offline/sw.js) with the list of files in this build; see docs/specs/phone-access-spec.md. */
function serviceWorker(name: string, attachmentPath: string): Plugin {
  return {
    name: 'offline-service-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const publicFiles = (fs.readdirSync('public', { recursive: true }) as string[])
        .filter((f) => !path.basename(f).startsWith('.') && fs.statSync(path.join('public', f)).isFile())
        .map((f) => f.split(path.sep).join('/'))
      const source = fs.readFileSync('src/offline/sw.js', 'utf-8')
      const hash = createHash('sha256').update(source)
      for (const f of publicFiles) hash.update(f).update(fs.readFileSync(path.join('public', f)))
      for (const [file, item] of Object.entries(bundle)) hash.update(file).update(item.type === 'chunk' ? item.code : item.source)
      // Browsers that support service workers use the woff2 fonts.
      const built = Object.keys(bundle).filter((f) => f !== 'index.html' && !/\.(?:ttf|woff|map)$/.test(f))
      const values: Record<string, string> = {
        __VERSION__: hash.digest('hex').slice(0, 16),
        __NAME__: name,
        '"__ATTACHMENT_PATH__"': JSON.stringify(attachmentPath),
        __FILES__: JSON.stringify(['/', ...[...publicFiles, ...built].map((f) => `/${f}`)]),
      }
      const body = Object.entries(values).reduce((text, [key, value]) => text.replaceAll(key, () => value), source)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: body })
    },
  }
}

const backendTarget =
  process.env.VITE_MENTORION_API_URL ||
  (process.env.MENTORION_PORT ? `http://localhost:${process.env.MENTORION_PORT}` : null) ||
  readRuntimeApiUrl() ||
  'http://localhost:8000'

// Extra Host names Vite answers to, e.g. the Tailscale name `tailscale serve` forwards.
// Only exact names pass (`*` and `.ts.net` are ignored), so Vite's DNS rebinding protection stays on.
const { MENTORION_ALLOWED_HOSTS = '' } = loadEnv('', path.resolve(__dirname, '..'), 'MENTORION_')
const allowedHosts = MENTORION_ALLOWED_HOSTS.split(',').map((h) => h.trim().toLowerCase()).filter((h) => /^[a-z0-9][a-z0-9.-]*$/.test(h))

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), mentorionRuntimeRegistryPlugin(), serviceWorker('mentorion', '^/api/library/notes/\\d+/files/')],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: Number(process.env.VITE_PORT || 5173),
    strictPort: false,
    allowedHosts,
    proxy: {
      '/api': {
        target: backendTarget,
        changeOrigin: true,
      },
      '/health': {
        target: backendTarget,
        changeOrigin: true,
      },
    },
  },
})
