export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export const LOG_LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export interface LogEntry {
  level: LogLevel;
  message: string;
  category?: string;
  data?: Record<string, unknown>;
  timestamp: number;
}

/**
 * Transport interface — determines WHERE and HOW logs are rendered.
 * Swap transports without changing callers (Strategy pattern).
 */
export interface LogTransport {
  write(entry: LogEntry): void;
}
