// Static assets
// Content-hashed Angular build output: an 8-char base64url hash before the
// extension (chunk-B3-qTyJy.js, styles-PEDBJHIE.css, chunk--1gmbzpq.js,
// media/fa-solid-900-7ICWWULB.woff2). Used to decide which files get
// immutable long-lived cache headers.
export const RE_HASHED_ASSET = /-[\w-]{8}\.(?:js|css|woff2?|ttf|eot|svg)$/i

// Character / string manipulation
export const RE_COLON = /:/g
export const RE_CHAR_PAIRS = /.{1,2}/g
export const RE_HYPHEN = /-/
export const RE_HYPHEN_GLOBAL = /-/g
export const RE_WHITESPACE = /\s+/
export const RE_NON_WORD = /[^\p{L}\p{N}]+/u

// URL patterns
export const RE_URL_WITH_OPTIONAL_PAREN = /\(?(?:https?|ftp):\/\/[\n\S]+/g
export const RE_URL = /(?:https?|ftp):\/\/[\n\S]+/g
export const RE_GITHUB_REPO = /https:\/\/github.com\/([^/]+)\/([^/#]+)/

// Encoding
export const RE_ENCODED_AT = /%40/g
export const RE_WORD_SEQUENCE = /\w\S*/g
export const RE_NON_NUMERIC_DOT = /[^0-9.]/g

// CORS
export const RE_DEV_SERVER_ORIGIN = /^https?:\/\/[^:]+:(?:4200|8080)$/

// The ports `ng serve` listens on. Used to tell a genuine Angular dev server
// apart from any other origin a caller might supply.
export const DEV_SERVER_PORTS = new Set(['4200', '8080'])

// Homebridge service
export const RE_SERVICE_NAME = /^[a-z0-9-]+$/i

// POSIX OS username — used to validate `--user` before interpolating into
// sudoers entries / service files. Matches `useradd` / Linux NAME_REGEX.
export const RE_OS_USERNAME = /^[a-z_][a-z0-9_-]*\$?$/

// npm package parsing
export const RE_SCOPED = /^(@[^/]+\/[^@/]+)(?:@([^/]+))?(\/.*)?$/
export const RE_NON_SCOPED = /^([^@/]+)(?:@([^/]+))?(\/.*)?$/

// Plugin identification
export const RE_PLUGIN_NAME = /^(?:@[\w-]+(?:\.[\w-]+)*\/)?homebridge-[\w-]+$/i

// A version, range or dist-tag to install: no spaces and no characters a shell would act on (other than the
// range operators, which are passed as one argv entry and never through a shell on Linux and macOS)
export const RE_NPM_VERSION = /^[\w.\-^~>=<*|+]+$/

// Characters cmd.exe acts on. On Windows npm is `npm.cmd`, which cmd.exe runs, and node-pty quotes an argument
// only when it has a space, so `1.0.0&calc` would run calc. These are refused in any npm argument there.
export const RE_CMD_METACHARACTERS = /[&|<>^%!"]/

// MAC address / device ID
export const RE_DEVICE_ID = /^[0-9a-f]{2}(?::?[0-9a-f]{2}){5}$/i
export const RE_USERNAME = /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i
export const RE_HEX_12 = /^[a-f0-9]{12}$/i
export const RE_HEX_ANY = /^[a-f0-9]+$/i

// Network
// The zone of an IPv6 address given as a scope id (fe80::1%3) rather than an interface name (fe80::1%eth0)
export const RE_DIGITS_ONLY = /^\d+$/

// Homebridge accessory / cache files
export const RE_ACCESSORY_INFO_FILE = /AccessoryInfo\.([A-Fa-f0-9]+)\.json$/
export const RE_CACHED_ACCESSORIES_EXACT = /^cachedAccessories\.([A-F,0-9]+)$/
export const RE_CACHED_ACCESSORIES = /cachedAccessories\.([A-F,0-9]+)/
export const RE_EXTERNAL_ACCESSORIES_EXACT = /^externalAccessories\.([A-F,0-9]+)$/

// Homebridge bridge config
export const RE_PIN = /^\d{3}-\d{2}-\d{3}$/
export const RE_CONFIG_BACKUP = /^config.json.\d{09,15}/
export const RE_VALID_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ']*[\p{L}\p{N}]$/u

// SSL / TLS
export const RE_PRIVATE_KEY = /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/
export const RE_CERTIFICATE = /-----BEGIN CERTIFICATE-----/
export const RE_IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/
export const RE_IPV6 = /^(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}$/i

// Backup
export const RE_BACKUP_FILENAME = /^homebridge-backup-[0-9a-z]{12}.\d{09,15}.tar.gz/i
export const RE_BACKUP_ID = /^[0-9a-z]{12}\.\d{9,15}$/i

// Version tags
export const RE_PRERELEASE_TYPE = /-(beta|alpha|test)\b/
export const RE_BETA_DATE = /^beta-\d{4}-\d{2}-\d{2}$/i
export const RE_TEST_DATE = /^test-\d{4}-\d{2}-\d{2}$/i
export const RE_TRAILING_DATE = /\d{4}-\d{2}-\d{2}$/
export const RE_STABLE_DATE = /^\d{4}-\d{2}-\d{2}$/

// Terminal output
// The escape sequences that open with ESC, read by their ECMA-48 class: a CSI
// to its final byte, a control string (OSC, DCS, SOS, PM or APC) to BEL, ST,
// the next ESC or the end of its line, an nF escape through its intermediate
// bytes to its final character, and a one-character Fp, Fe or Fs escape. The
// UI's log view drops each of these too. Control characters stay, since line
// endings and tabs are text here.
// eslint-disable-next-line no-control-regex
export const RE_ANSI_COLOUR = /\x1B(?:\[[\x30-\x3F]*[\x20-\x2F]*[\x40-\x7E]|[\]PX^_][^\x07\x1B\x9C\n]*(?:\x07|\x9C|\x1B\\)?|[\x20-\x2F]+[\x30-\x7E]|[\x30-\x7E])/g

// An escape sequence cut short, matched from its escape character to the end of
// the text: an ESC alone, a CSI before its final byte, a control string before
// its end, or an nF escape before its final character. A stream that strips
// escape sequences chunk by chunk holds this back and finishes it with the next
// chunk.
// eslint-disable-next-line no-control-regex
export const RE_ANSI_COLOUR_UNFINISHED = /^\x1B(?:\[[\x30-\x3F]*[\x20-\x2F]*|[\]PX^_][^\x07\x1B\x9C\n]*|[\x20-\x2F]*)$/

// Log lines written by the hb-service supervisor, which carry level tags in
// the form `[HB Supervisor]<ansi reset> [LEVEL] message`. Scoped to the
// `[HB Supervisor]` marker so Homebridge core and plugin output is untouched.
// eslint-disable-next-line no-control-regex
export const RE_SUPERVISOR_DEBUG_LINE = /^.*\[HB Supervisor\](?:\x1B\[\d+m)?\s*\[DEBUG\].*(?:\r?\n\r?|$)/gm
// eslint-disable-next-line no-control-regex
export const RE_SUPERVISOR_LEVEL_TAG = /(\[HB Supervisor\](?:\x1B\[\d+m)?\s*)\[(INFO|SUCCESS|ERROR|WARN|DEBUG|VERBOSE)\]\s*([^\r\n]*)/g

// Security
export const RE_PATH_TRAVERSAL = /^(\.\.(\/|\\|$))+/
export const RE_STATIC_ASSET_EXT = /^.*\.(?:jpe?g|gif|png|svg|ttf|woff2|css)$/i

// Allowlist for user-configured host / Homebridge restart and shutdown
// commands (`ui.restart`, `ui.linux.restart`, `ui.linux.shutdown`).
//
// Matches an optional `sudo` with simple flags (`-n`, `-E`, `-nE`, ...)
// followed by one of a small fixed set of trusted binaries
// (systemctl/service/shutdown/reboot/poweroff/halt/init), then zero or
// more space-separated arguments composed only of alphanumerics, dot,
// underscore, slash, dash, colon, equals. No shell metacharacters
// (`;`, `&`, `|`, `$`, `()`, backtick, redirects, quotes) — those
// would let an admin who can edit config.json inject arbitrary shell
// commands. Docker-mode `ui.restart` is set by the loader (not via
// the save endpoint), so it intentionally bypasses this allowlist.
export const RE_SAFE_RESTART_CMD = /^(?:sudo(?:\s+-[a-zA-Z]+)*\s+)?(?:systemctl|service|shutdown|reboot|poweroff|halt|init)(?:\s+[\w./:=-]+)*\s*$/
