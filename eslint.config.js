import js from '@eslint/js';
import prettier from 'eslint-plugin-prettier';
import globals from 'globals';

export default [
    // test*.js は .gitignore で除外している手元用のファイル
    { ignores: ['docs/', 'coverage/', '**/test*.js'] },
    js.configs.recommended,
    {
        languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node },
        plugins: { prettier },
        rules: { 'prettier/prettier': 'error' },
    },
];
