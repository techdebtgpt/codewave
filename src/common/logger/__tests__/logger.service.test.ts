import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LoggerService } from '../logger.service';
import { CaptureTransport } from '../transports/capture.transport';
import { SilentTransport } from '../transports/silent.transport';
import { CliTransport } from '../transports/cli.transport';
import { LogEntry } from '../types';

describe('LoggerService', () => {
  let capture: CaptureTransport;

  beforeEach(() => {
    capture = new CaptureTransport();
    LoggerService.setTransport(capture);
    LoggerService.setLevel('debug'); // Allow all levels by default in tests
  });

  afterEach(() => {
    LoggerService.resetForTests();
  });

  describe('basic logging', () => {
    it('should log debug messages', () => {
      LoggerService.debug('test debug');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].level).toBe('debug');
      expect(capture.entries[0].message).toBe('test debug');
    });

    it('should log info messages', () => {
      LoggerService.info('test info');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].level).toBe('info');
    });

    it('should log warn messages', () => {
      LoggerService.warn('test warn');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].level).toBe('warn');
    });

    it('should log error messages', () => {
      LoggerService.error('test error');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].level).toBe('error');
    });

    it('should include category when provided', () => {
      LoggerService.info('msg', { category: 'static-analysis' });
      expect(capture.entries[0].category).toBe('static-analysis');
    });

    it('should include data when provided', () => {
      LoggerService.info('msg', { data: { count: 5 } });
      expect(capture.entries[0].data).toEqual({ count: 5 });
    });

    it('should include timestamp', () => {
      const before = Date.now();
      LoggerService.info('msg');
      const after = Date.now();
      expect(capture.entries[0].timestamp).toBeGreaterThanOrEqual(before);
      expect(capture.entries[0].timestamp).toBeLessThanOrEqual(after);
    });
  });

  describe('level filtering', () => {
    it('should drop debug when level is info', () => {
      LoggerService.setLevel('info');
      LoggerService.debug('dropped');
      LoggerService.info('kept');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].message).toBe('kept');
    });

    it('should drop debug and info when level is warn', () => {
      LoggerService.setLevel('warn');
      LoggerService.debug('dropped');
      LoggerService.info('dropped');
      LoggerService.warn('kept');
      LoggerService.error('kept');
      expect(capture.entries).toHaveLength(2);
    });

    it('should only keep error when level is error', () => {
      LoggerService.setLevel('error');
      LoggerService.debug('dropped');
      LoggerService.info('dropped');
      LoggerService.warn('dropped');
      LoggerService.error('kept');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].level).toBe('error');
    });

    it('should keep all when level is debug', () => {
      LoggerService.setLevel('debug');
      LoggerService.debug('d');
      LoggerService.info('i');
      LoggerService.warn('w');
      LoggerService.error('e');
      expect(capture.entries).toHaveLength(4);
    });
  });

  describe('transport swapping', () => {
    it('should use the last set transport', () => {
      const capture2 = new CaptureTransport();
      LoggerService.setTransport(capture2);
      LoggerService.info('goes to capture2');
      expect(capture.entries).toHaveLength(0);
      expect(capture2.entries).toHaveLength(1);
    });

    it('should produce no output with SilentTransport', () => {
      LoggerService.setTransport(new SilentTransport());
      LoggerService.info('silent');
      LoggerService.error('silent');
      // No error thrown, no output — just verifying it doesn't crash
    });
  });

  describe('resetForTests', () => {
    it('should reset level to info', () => {
      LoggerService.setLevel('error');
      LoggerService.resetForTests();
      // After reset, level should be info — reattach capture to verify
      LoggerService.setTransport(capture);
      LoggerService.debug('dropped after reset');
      LoggerService.info('kept after reset');
      expect(capture.entries).toHaveLength(1);
      expect(capture.entries[0].message).toBe('kept after reset');
    });
  });
});

describe('CaptureTransport', () => {
  let capture: CaptureTransport;

  beforeEach(() => {
    capture = new CaptureTransport();
  });

  it('should capture entries', () => {
    const entry: LogEntry = {
      level: 'info',
      message: 'test',
      timestamp: Date.now(),
    };
    capture.write(entry);
    expect(capture.entries).toHaveLength(1);
    expect(capture.entries[0]).toBe(entry);
  });

  it('should clear entries', () => {
    capture.write({ level: 'info', message: 'a', timestamp: Date.now() });
    capture.write({ level: 'warn', message: 'b', timestamp: Date.now() });
    expect(capture.entries).toHaveLength(2);
    capture.clear();
    expect(capture.entries).toHaveLength(0);
  });

  it('should filter by level', () => {
    capture.write({ level: 'info', message: 'a', timestamp: Date.now() });
    capture.write({ level: 'warn', message: 'b', timestamp: Date.now() });
    capture.write({ level: 'info', message: 'c', timestamp: Date.now() });
    expect(capture.getByLevel('info')).toHaveLength(2);
    expect(capture.getByLevel('warn')).toHaveLength(1);
    expect(capture.getByLevel('error')).toHaveLength(0);
  });

  it('should filter by category', () => {
    capture.write({
      level: 'info',
      message: 'a',
      category: 'static-analysis',
      timestamp: Date.now(),
    });
    capture.write({
      level: 'info',
      message: 'b',
      category: 'vectorstore',
      timestamp: Date.now(),
    });
    capture.write({
      level: 'warn',
      message: 'c',
      category: 'static-analysis',
      timestamp: Date.now(),
    });
    expect(capture.getByCategory('static-analysis')).toHaveLength(2);
    expect(capture.getByCategory('vectorstore')).toHaveLength(1);
    expect(capture.getByCategory('unknown')).toHaveLength(0);
  });
});

describe('CliTransport', () => {
  it('should write to process.stderr', () => {
    const transport = new CliTransport();
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    transport.write({
      level: 'info',
      message: 'test output',
      timestamp: Date.now(),
    });

    expect(stderrSpy).toHaveBeenCalledTimes(1);
    const output = stderrSpy.mock.calls[0][0] as string;
    expect(output).toContain('test output');
    expect(output).toContain('[info]');
    expect(output.endsWith('\n')).toBe(true);
  });

  it('should include category in output', () => {
    const transport = new CliTransport();
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    transport.write({
      level: 'warn',
      message: 'timeout',
      category: 'static-analysis',
      timestamp: Date.now(),
    });

    const output = stderrSpy.mock.calls[0][0] as string;
    expect(output).toContain('[static-analysis]');
    expect(output).toContain('[warn]');
    expect(output).toContain('timeout');
  });

  it('should not write to stdout', () => {
    const transport = new CliTransport();
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

    transport.write({ level: 'info', message: 'test', timestamp: Date.now() });

    expect(stdoutSpy).not.toHaveBeenCalled();
  });
});
