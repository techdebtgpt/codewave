import { ToolAvailability } from './types';

type AvailabilityComputer = () => ToolAvailability | Promise<ToolAvailability>;

export class ToolInstallerCache {
  private static cachedAvailabilityByMode: Map<string, ToolAvailability> = new Map();
  private static inFlightAvailabilityByMode: Map<string, Promise<ToolAvailability>> = new Map();

  static reset(): void {
    ToolInstallerCache.cachedAvailabilityByMode.clear();
    ToolInstallerCache.inFlightAvailabilityByMode.clear();
  }

  static async getOrCompute(
    autoInstall: boolean,
    autoInstallSystemDeps: boolean,
    computeAvailability: AvailabilityComputer
  ): Promise<ToolAvailability> {
    const cacheKey = ToolInstallerCache.getCacheKey(autoInstall, autoInstallSystemDeps);

    const cachedAvailability = ToolInstallerCache.cachedAvailabilityByMode.get(cacheKey);
    if (cachedAvailability) {
      return cachedAvailability;
    }

    const inFlightAvailability = ToolInstallerCache.inFlightAvailabilityByMode.get(cacheKey);
    if (inFlightAvailability) {
      return inFlightAvailability;
    }

    const availabilityPromise = Promise.resolve(computeAvailability())
      .then((availability) => {
        ToolInstallerCache.cachedAvailabilityByMode.set(cacheKey, availability);
        return availability;
      })
      .finally(() => {
        ToolInstallerCache.inFlightAvailabilityByMode.delete(cacheKey);
      });

    ToolInstallerCache.inFlightAvailabilityByMode.set(cacheKey, availabilityPromise);
    return availabilityPromise;
  }

  private static getCacheKey(autoInstall: boolean, autoInstallSystemDeps: boolean): string {
    return `auto:${autoInstall ? 'on' : 'off'}|sysdeps:${autoInstallSystemDeps ? 'on' : 'off'}`;
  }
}
