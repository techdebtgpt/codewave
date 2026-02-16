import { ToolAvailability } from './types';

const AUTO_INSTALL_CACHE_KEY = 'auto-install-enabled';
const NO_AUTO_INSTALL_CACHE_KEY = 'auto-install-disabled';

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
    computeAvailability: AvailabilityComputer
  ): Promise<ToolAvailability> {
    const cacheKey = ToolInstallerCache.getCacheKey(autoInstall);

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

  private static getCacheKey(autoInstall: boolean): string {
    return autoInstall ? AUTO_INSTALL_CACHE_KEY : NO_AUTO_INSTALL_CACHE_KEY;
  }
}
