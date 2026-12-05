import { defineConfig, fontProviders } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import sigmx from '@sigmx/astro';
import tailwindcss from '@tailwindcss/vite';
import { d1, r2 } from '@emdash-cms/cloudflare';
import emdash from 'emdash/astro';

// https://astro.build/config
export default defineConfig({
  site: 'https://manhole.gallery',
  // EmDash serves content through live collections, so pages render on the server.
  output: 'server',
  adapter: cloudflare(),
  image: {
    layout: 'constrained',
    responsiveStyles: true,
  },
  integrations: [
    react(),
    // Browser interactivity: sigmx attributes in the markup; only the plugins in use are shipped.
    sigmx({ plugins: 'auto' }),
    emdash({
      // Bindings are declared in wrangler.jsonc.
      database: d1({ binding: 'DB', session: 'auto', coalesce: true }),
      storage: r2({ binding: 'MEDIA' }),
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
  // Brand typefaces: Fraunces for display, Inter for the interface.
  fonts: [
    {
      provider: fontProviders.google(),
      name: 'Fraunces',
      cssVariable: '--font-fraunces',
      weights: [600, 700, 900],
      styles: ['normal', 'italic'],
      fallbacks: ['Georgia', 'serif'],
    },
    {
      provider: fontProviders.google(),
      name: 'Inter',
      cssVariable: '--font-inter',
      weights: [400, 500, 600, 700],
      styles: ['normal'],
      fallbacks: ['ui-sans-serif', 'system-ui', 'sans-serif'],
    },
  ],
  devToolbar: { enabled: false },
});
