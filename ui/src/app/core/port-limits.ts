// The lowest and highest port that a field takes. The checks and the texts both read them, so a text cannot name
// another number than the check uses

// The port of a bridge (HAP) and of the UI, and each end of a range of ports
export const PORT_MIN = 1025
export const PORT_MAX = 65533

// The Matter port of a bridge: what Homebridge itself takes (`validatePort` in its `matter/configValidator.ts`).
// A port outside of this is refused there, and Matter then does not start
export const MATTER_PORT_MIN = 1025
export const MATTER_PORT_MAX = 65534

// The ports that the UI does not give to Matter, as other services often use them
export const MATTER_RESERVED_PORTS = [5353, 8080, 8443]
