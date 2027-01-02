import process from 'node:process'

/**
 * The folders of a test run, as plain strings.
 *
 * Each spec sets `UIX_STORAGE_PATH` and `UIX_CONFIG_PATH` in its `beforeAll`. For the compiler a value from
 * `process.env` can always be missing, and a test that went on without one would read or write in the wrong place.
 * So these give the value, and stop the test when it is not set.
 */
function required(name: 'UIX_CONFIG_PATH' | 'UIX_STORAGE_PATH'): string {
  const value = process.env[name]
  if (!value) {
    throw new Error(`${name} is not set. A spec sets it in its beforeAll.`)
  }
  return value
}

/** The storage folder of the test run (`test/.homebridge`) */
export function testStoragePath(): string {
  return required('UIX_STORAGE_PATH')
}

/** The config.json of the test run */
export function testConfigPath(): string {
  return required('UIX_CONFIG_PATH')
}
