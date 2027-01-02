/* eslint-disable no-var, vars-on-top */

interface NodeModule {
  id: string
}

interface HomebridgeBackupDefaults {
  maxBackupSize: number
  maxBackupSizeText: string
  maxBackupFileSize: number
  maxBackupFileSizeText: string
}

interface HomebridgeTerminalDefaults {
  bufferSize: number
}

declare var module: NodeModule
declare var backup: HomebridgeBackupDefaults
declare var terminal: HomebridgeTerminalDefaults

// The tool that mirrors the global styles for a right-to-left page (see rtl-styles.postcss.cjs). It ships no
// types, and only a test imports it
declare module 'rtlcss' {
  const rtlcss: { process: (css: string) => string }
  export default rtlcss
}

declare module 'jwt-decode' {
  function decode(token: string): any
  namespace decode {}
  export = decode
}
