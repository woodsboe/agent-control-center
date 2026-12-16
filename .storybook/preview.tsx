import type { Preview } from '@storybook/nextjs-vite';
import { useLayoutEffect } from 'react';
import { I18nProvider } from 'react-aria-components';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@/styles/globals.css';
import './preview.css';

const preview: Preview = {
  tags: ['autodocs'],
  initialGlobals: { theme: 'light' },
  globalTypes: {
    theme: {
      description: 'Application theme',
      toolbar: {
        icon: 'paintbrush',
        dynamicTitle: true,
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
      },
    },
  },
  parameters: {
    nextjs: { appDirectory: true },
    backgrounds: { disable: true },
    a11y: { test: 'error' },
    controls: {
      // Keep inherited low-level DOM handlers out of the component controls.
      exclude:
        /^(ref$|render$|style$|slot$|form|on(Hover|Key|Focus|Blur|Press[A-Z])|aria-(?!label$))/,
    },
  },
  decorators: [
    function Theme(Story, { globals }) {
      // Overlays are portaled outside the story, so apply the theme to the document.
      useLayoutEffect(() => {
        document.documentElement.dataset.theme = globals.theme;
      }, [globals.theme]);
      return (
        <I18nProvider locale="en-US">
          <Story />
        </I18nProvider>
      );
    },
  ],
};

export default preview;
