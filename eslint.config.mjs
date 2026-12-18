import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Vendored minified opus-recorder encoder worker (served statically).
    'public/opus/**',
    // AWS CDK app: its own package, tsconfig and tooling.
    'infra/**',
  ]),
  // Architecture boundaries: vendor SDKs stay inside platform modules,
  // and modules are used only through their public index.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/server/platform/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@aws-sdk/*'],
              message:
                'Use a module from @/server/platform instead of the AWS SDK directly.',
            },
            {
              group: ['@/server/platform/*/*', '**/server/platform/*/*'],
              message:
                'Import a platform module through its index, e.g. @/server/platform/db.',
            },
          ],
        },
      ],
    },
  },
]);

export default eslintConfig;
