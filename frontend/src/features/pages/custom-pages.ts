import { useApi } from '@/lib/api';

type Build = { name: string; ready: boolean };
export type CustomPage = { name: string; assetPath: string; route: string };

/** Builds are owner-filtered by the API. Each activated name has one stable page URL. */
export function useCustomPages(userId?: string) {
  const result = useApi<{ builds: Build[] }>(userId ? '/api/pages/builds' : null);
  const names = [...new Set((result.data?.builds ?? []).filter(build => build.ready).map(build => build.name))];
  const pages: CustomPage[] = names.sort((a, b) => a.localeCompare(b)).map(name => {
    const assetPath = `users/${userId}/pages/${name}`;
    return { name, assetPath, route: `/mf/${assetPath}` };
  });
  return { ...result, pages };
}
