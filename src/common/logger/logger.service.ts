import { LogLevel, LogEntry, LogTransport, LOG_LEVEL_RANK } from './types';
import { CliTransport } from './transports/cli.transport';

export class LoggerService {
  private static transport: LogTransport = new CliTransport();
  private static level: LogLevel = 'info';

  /** Swap the active transport (call once at entry point startup) */
  static setTransport(transport: LogTransport): void {
    LoggerService.transport = transport;
  }

  /** Set minimum log level (entries below this are dropped) */
  static setLevel(level: LogLevel): void {
    LoggerService.level = level;
  }

  /** Reset to defaults — used in tests to prevent cross-test state leakage */
  static resetForTests(): void {
    LoggerService.transport = new CliTransport();
    LoggerService.level = 'info';
  }

  static debug(
    message: string,
    opts?: { category?: string; data?: Record<string, unknown> }
  ): void {
    LoggerService.log('debug', message, opts);
  }

  static info(
    message: string,
    opts?: { category?: string; data?: Record<string, unknown> }
  ): void {
    LoggerService.log('info', message, opts);
  }

  static warn(
    message: string,
    opts?: { category?: string; data?: Record<string, unknown> }
  ): void {
    LoggerService.log('warn', message, opts);
  }

  static error(
    message: string,
    opts?: { category?: string; data?: Record<string, unknown> }
  ): void {
    LoggerService.log('error', message, opts);
  }

  private static log(
    level: LogLevel,
    message: string,
    opts?: { category?: string; data?: Record<string, unknown> }
  ): void {
    if (LOG_LEVEL_RANK[level] < LOG_LEVEL_RANK[LoggerService.level]) {
      return;
    }

    const entry: LogEntry = {
      level,
      message,
      category: opts?.category,
      data: opts?.data,
      timestamp: Date.now(),
    };

    LoggerService.transport.write(entry);
  }
}
