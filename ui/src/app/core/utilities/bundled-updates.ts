import { EnvInterface } from '@/app/core/settings.interfaces'

/** Whether Homebridge, the UI and Node.js come together in a Docker image or in an apt package that can update itself. */
export function comesInPackage(env: EnvInterface): boolean {
  return env.runningInDocker || env.canUpdateAptPackage
}

/** Whether these three are only updated with that package. This is the default: the user can choose to see their own updates. */
export function hidesBundledUpdates(env: EnvInterface): boolean {
  return comesInPackage(env) && !env.showBundledUpdates
}
