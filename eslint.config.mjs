import eslint from '@eslint/js'
import eslintConfigPrettier from 'eslint-config-prettier'
import importPlugin from 'eslint-plugin-import'
import tseslint from 'typescript-eslint'

export default tseslint.config(
    {
        ignores: ['node_modules/**', 'build/**', 'dist/**', 'coverage/**'],
    },
    eslint.configs.recommended,
    ...tseslint.configs.recommended,
    importPlugin.flatConfigs.recommended,
    eslintConfigPrettier,
    {
        languageOptions: {
            parser: tseslint.parser,
            ecmaVersion: 'latest',
            sourceType: 'module',
            globals: {
                window: 'readonly',
                document: 'readonly',
                console: 'readonly',
                fetch: 'readonly',
                setTimeout: 'readonly',
                clearTimeout: 'readonly',
                localStorage: 'readonly',
                jest: 'readonly',
                describe: 'readonly',
                expect: 'readonly',
                beforeEach: 'readonly',
                alert: 'readonly',
                confirm: 'readonly',
                navigator: 'readonly',
                MutationObserver: 'readonly',
                IntersectionObserver: 'readonly',
                setInterval: 'readonly',
                clearInterval: 'readonly',
                WinBox: 'readonly',
                Chart: 'readonly',
                XLSX: 'readonly',
                indexedDB: 'readonly',
                AbortController: 'readonly',
                updateWalletUI: 'readonly',
                showToast: 'readonly',
                fallbackColors: 'readonly',
                getComputedStyle: 'readonly',
                URLSearchParams: 'readonly',
                Event: 'readonly',
                performance: 'readonly',
                CustomEvent: 'readonly',
                switchCompareTab: 'readonly',
            },
        },
        settings: {
            'import/resolver': {
                node: {
                    extensions: ['.js', '.mjs'],
                },
            },
        },
        rules: {
            'no-console': ['warn', { allow: ['warn', 'error'] }],
            'import/no-unresolved': 'off', // Desligado temporariamente pois o projeto é Vanilla JS e os imports não possuem extensões locais
            'import/order': 'off', // Desligado preventivamente pois a v2.32 do plugin quebra no ESLint v10 (SourceCode API)
            '@typescript-eslint/no-explicit-any': 'off',
            '@typescript-eslint/no-unused-vars': 'warn',
            '@typescript-eslint/no-unused-expressions': 'warn',
            'no-empty': 'warn',
            'no-useless-assignment': 'warn',
            'no-useless-escape': 'warn',
            'no-dupe-keys': 'warn',
            'no-prototype-builtins': 'warn',
            'preserve-caught-error': 'warn',
        },
    },
    {
        files: ['js/modules/diagnostics.js'],
        rules: {
            'no-console': 'off',
        },
    },
)
