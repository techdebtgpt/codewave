import chalk from 'chalk';
import { LogEntry, LogLevel, LogTransport } from '../types';

/**
 * CLI Transport — writes human-readable output to process.stderr.
 * Uses chalk for colors. Never touches stdout.
 */
export class CliTransport implements LogTransport {
  write(entry: LogEntry): void {
    const prefix = this.formatPrefix(entry.level);
    const category = entry.category ? ` [${entry.category}]` : '';
    process.stderr.write(`${prefix}${category} ${entry.message}\n`);
  }

  private formatPrefix(level: LogLevel): string {
    switch (level) {
      case 'debug':
        return chalk.gray('[debug]');
      case 'info':
        return chalk.cyan('[info]');
      case 'warn':
        return chalk.yellow('[warn]');
      case 'error':
        return chalk.red('[error]');
    }
  }
}
