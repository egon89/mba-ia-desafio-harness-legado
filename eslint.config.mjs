// G2: lint de api/ e web/ (rodado por `npm run gates`, com --max-warnings=0).
// Sem `ignores` cobrindo api/src ou web/src: o ESLint já ignora só node_modules/.
import tseslint from 'typescript-eslint'

const arquivos = ['api/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}', 'web/**/*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}']

export default tseslint.config(
  {
    // Só saída de build e pacotes de terceiros, fora de api/src e web/src.
    ignores: ['**/node_modules/**', 'api/dist/**', 'web/dist/**'],
  },
  {
    // Comentário `eslint-disable` não tem efeito e vira aviso (que reprova com --max-warnings=0).
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
  },
  ...tseslint.configs.recommended.map((c) => ({ ...c, files: arquivos })),
  {
    files: arquivos,
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'all', ignoreRestSiblings: false }],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': true, 'ts-check': false },
      ],
    },
  },
)
