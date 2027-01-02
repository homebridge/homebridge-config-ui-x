// The limits of the number fields. The checks below and the texts under the fields both read them, so a text
// cannot name another number than the check uses
export const PORT_MIN = 1025
export const PORT_MAX = 65533
export const MATTER_PORT_MIN = 1024
export const MATTER_PORT_MAX = 65535
export const MATTER_RESERVED_PORTS = [5353, 8080, 8443]
export const LOG_SIZE_MIN = -1
export const SESSION_MAX_DAYS = 365
export const SESSION_MAX_HOURS = 23
export const SESSION_MAX_MINUTES = 59
export const SESSION_MIN_MINUTES = 10
