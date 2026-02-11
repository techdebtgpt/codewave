import { LogEntry, LogLevel, LogTransport } from '../types';

/**
 * Capture Transport — stores entries in an array. Used in tests.
 * Enables asserting on log output without mocking console.
 */
export class CaptureTransport implements LogTransport {
  readonly entries: LogEntry[] = [];

  write(entry: LogEntry): void {
    this.entries.push(entry);
  }

  clear(): void {
    this.entries.length = 0;
  }

  getByLevel(level: LogLevel): LogEntry[] {
    return this.entries.filter((e) => e.level === level);
  }

  getByCategory(category: string): LogEntry[] {
    return this.entries.filter((e) => e.category === category);
  }
}
