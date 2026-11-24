import type { SessionControls } from '@/features/auth/AuthGate';

export type CustomPage = { name: string; assetPath: string; route: string };

export function customPageDirectory(session?: SessionControls) {
  const pages: CustomPage[] = (session?.customPages ?? []).map(assetPath => ({
    name: assetPath.split('/').at(-1) ?? assetPath,
    assetPath,
    route: `/mf/${assetPath}`,
  }));
  const loading = session?.refreshing ?? false;
  return {
    pages,
    loading,
    error: session?.directoryError || (session && !loading && !session.customPages ? 'Could not load your pages.' : ''),
    retry: session?.refresh,
  };
}
