import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const { VITE_SUPABASE_PUBLISHABLE_KEY: key } = loadEnv(mode, '.', 'VITE_')
  if (key && !key.startsWith('sb_publishable_') && !isLegacyAnonKey(key)) {
    throw new Error('Use a Supabase publishable or legacy anon key for VITE_SUPABASE_PUBLISHABLE_KEY.')
  }
  return {
    plugins: [react()],
    build: { rolldownOptions: { input: ['index.html', 'admin/index.html'] } },
  }
})

function isLegacyAnonKey(key: string) {
  try {
    const payload = key.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')
    return JSON.parse(atob(payload)).role === 'anon'
  } catch {
    return false
  }
}
