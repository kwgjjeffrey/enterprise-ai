import type { PageSchema } from '@/lib/pages/schema';
import { object } from '@/lib/pages/fields';

export const customPagesPage: PageSchema = {
  browser_only: 'Workspace navigation directory. Each published custom page has its own Agent contract.',
  asset_path: 'recruitment/custom-pages', display_name: 'Custom pages',
  description: 'Open pages created and published by the current user.',
  default_view: 'main', screen: 'custom-pages',
  invocation: { kind: 'page', target: 'recruitment', route: '/custom-pages', handler: 'recruitment/custom-pages' },
  views: { main: { description: 'Your published page directory.', query: [], params: object('Directory parameters.', {}), returns: object('Directory navigation.', {}) } },
};
