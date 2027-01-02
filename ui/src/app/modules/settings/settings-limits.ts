// The limits of the number fields. The checks below and the texts under the fields both read them, so a text
// cannot name another number than the check uses
export { MATTER_PORT_MAX, MATTER_PORT_MIN, MATTER_RESERVED_PORTS, PORT_MAX, PORT_MIN } from '@/app/core/port-limits'

export const LOG_SIZE_MIN = -1
export const SESSION_MAX_DAYS = 365
export const SESSION_MAX_HOURS = 23
export const SESSION_MAX_MINUTES = 59
export const SESSION_MIN_MINUTES = 10
