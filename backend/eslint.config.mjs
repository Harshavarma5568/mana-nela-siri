import frontend from '../eslint.config.js'

export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: frontend[0].languageOptions,
    rules: Object.fromEntries(Object.entries(frontend[0].rules).filter(([name])=>!name.startsWith('react-hooks/'))),
  },
]
