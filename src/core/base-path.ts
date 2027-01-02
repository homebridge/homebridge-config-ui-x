import process from 'node:process'

/**
 * The UI's own install folder: the one that holds its `package.json`, `public/` and `scripts/`.
 *
 * It is always set before any code asks for it. `env-setup.ts` sets it when `main.ts` loads, and `hb-service`
 * sets it before it loads the UI. The compiler cannot know that, so this is the one place that checks.
 */
export function uiBasePath(): string {
  const basePath = process.env.UIX_BASE_PATH
  if (!basePath) {
    throw new Error('UIX_BASE_PATH is not set.')
  }
  return basePath
}
