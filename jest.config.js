module.exports = {
  testEnvironment: 'jsdom',
  collectCoverage: true,
  collectCoverageFrom: [
    'js/**/*.js',
    '!js/**/*.test.js',
    '!**/node_modules/**'
  ],
  coverageDirectory: 'coverage',
  roots: ['<rootDir>/tests/unit', '<rootDir>/tests/integration'],
  moduleDirectories: ['node_modules', '<rootDir>']
};
