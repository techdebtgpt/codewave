import { ToolAvailability, ToolStatus } from './types';

type AvailabilityComputer = () => ToolAvailability | Promise<ToolAvailability>;

export class ToolInstallerCache {
  private static cachedSemgrepByMode: Map<string, ToolStatus> = new Map();
  private static cachedQltyByMode: Map<string, ToolStatus> = new Map();
  private static inFlightByMode: Map<string, Promise<ToolAvailability>> = new Map();

  static reset(): void {
    ToolInstallerCache.cachedSemgrepByMode.clear();
    ToolInstallerCache.cachedQltyByMode.clear();
    ToolInstallerCache.inFlightByMode.clear();
  }

  static async getOrCompute(
    autoInstall: boolean,
    autoInstallSystemDeps: boolean,
    computeAvailability: AvailabilityComputer
  ): Promise<ToolAvailability> {
    const cacheKey = ToolInstallerCache.getCacheKey(autoInstall, autoInstallSystemDeps);

    // Both tools cached — return immediately without any computation
    const cachedSemgrep = ToolInstallerCache.cachedSemgrepByMode.get(cacheKey);
    const cachedQlty = ToolInstallerCache.cachedQltyByMode.get(cacheKey);
    if (cachedSemgrep && cachedQlty) {
      return { semgrep: cachedSemgrep, qlty: cachedQlty };
    }

    // Deduplicate concurrent calls for the same mode
    const inFlight = ToolInstallerCache.inFlightByMode.get(cacheKey);
    if (inFlight) {
      return inFlight;
    }

    const availabilityPromise = Promise.resolve(computeAvailability())
      .then((availability) => {
        // Cache each tool independently — only cache successful results so that
        // transient failures (network down, install timeout) are retried on the
        // next call rather than being locked out for the process lifetime.
        if (availability.semgrep.available) {
          ToolInstallerCache.cachedSemgrepByMode.set(cacheKey, availability.semgrep);
        }
        if (availability.qlty.available) {
          ToolInstallerCache.cachedQltyByMode.set(cacheKey, availability.qlty);
        }
        return availability;
      })
      .finally(() => {
        ToolInstallerCache.inFlightByMode.delete(cacheKey);
      });

    ToolInstallerCache.inFlightByMode.set(cacheKey, availabilityPromise);
    return availabilityPromise;
  }

  private static getCacheKey(autoInstall: boolean, autoInstallSystemDeps: boolean): string {
    return `auto:${autoInstall ? 'on' : 'off'}|sysdeps:${autoInstallSystemDeps ? 'on' : 'off'}`;
  }
}
