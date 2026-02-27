import os from 'os';
import path from 'path';

export class ToolPaths {
  static getToolsDir(): string {
    const override = process.env.CODEWAVE_TOOLS_DIR;
    if (override && override.trim().length > 0) {
      return path.resolve(override);
    }
    return path.join(os.homedir(), '.codewave', 'tools');
  }

  static getBinDir(): string {
    return path.join(ToolPaths.getToolsDir(), 'bin');
  }

  static getVenvDir(): string {
    return path.join(ToolPaths.getToolsDir(), 'semgrep-venv');
  }

  static getManagedExecutablePath(toolName: string): string {
    return path.join(ToolPaths.getBinDir(), ToolPaths.binaryName(toolName));
  }

  static binaryName(toolName: string): string {
    return process.platform === 'win32' ? `${toolName}.exe` : toolName;
  }
}
