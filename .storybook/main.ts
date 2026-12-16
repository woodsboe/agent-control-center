import type { StorybookConfig } from '@storybook/nextjs-vite';

const config: StorybookConfig = {
  framework: '@storybook/nextjs-vite',
  stories: [
    '../stories/**/*.mdx',
    '../stories/**/*.stories.@(ts|tsx)',
    '../src/**/*.stories.@(ts|tsx)',
  ],
  addons: [
    '@storybook/addon-docs',
    '@storybook/addon-designs',
    '@storybook/addon-a11y',
    '@storybook/addon-vitest',
  ],
  storySorts: [{ order: ['Introduction', 'Foundations', 'Components', 'Patterns', 'Screens'] }],
  typescript: { reactDocgen: 'react-docgen-typescript' },
};

export default config;
