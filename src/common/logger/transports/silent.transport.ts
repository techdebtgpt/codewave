import { LogEntry, LogTransport } from '../types';

/**
 * Silent Transport — noop. Used when LoggerService output must be suppressed
 * (e.g., MCP mode). Stdout stays 100% clean for JSON-RPC protocol.
 */
export class SilentTransport implements LogTransport {
  write(_entry: LogEntry): void {
    // Intentionally empty
  }
}
