// src/config/default-config.ts
// Default configuration matching architecture-doc-generator pattern

import { AppConfig } from './config.interface';

export const STATIC_ANALYSIS_DEFAULT_EXCLUDED_PATHS = [
  '.git/**',
  'node_modules/**',
  '.venv/**',
  'venv/**',
  'env/**',
  'dist/**',
  'build/**',
  'out/**',
  'coverage/**',
  '.next/**',
  '.nuxt/**',
  '.cache/**',
  '.turbo/**',
  '**/__tests__/**',
  '**/test/**',
  '**/tests/**',
  '**/*.test.*',
  '**/*.spec.*',
  '**/*_test.*',
  '**/*_spec.*',
  // Documentation files are low-signal for static analyzers and expensive at scale.
  'docs/**',
  '**/*.md',
  '**/*.markdown',
  '**/*.mdx',
  '**/*.rst',
  '**/*.adoc',
  '**/*.asciidoc',
  // Lockfiles and generated dependency manifests across ecosystems.
  '**/package-lock.json',
  '**/npm-shrinkwrap.json',
  '**/yarn.lock',
  '**/pnpm-lock.yaml',
  '**/pnpm-lock.yml',
  '**/bun.lock',
  '**/bun.lockb',
  '**/deno.lock',
  '**/Pipfile.lock',
  '**/poetry.lock',
  '**/pdm.lock',
  '**/uv.lock',
  '**/pixi.lock',
  '**/requirements.lock',
  '**/conda-lock.yml',
  '**/conda-lock.yaml',
  '**/Gemfile.lock',
  '**/composer.lock',
  '**/Cargo.lock',
  '**/go.sum',
  '**/go.work.sum',
  '**/Package.resolved',
  '**/Podfile.lock',
  '**/Cartfile.resolved',
  '**/packages.lock.json',
  '**/paket.lock',
  '**/pubspec.lock',
  '**/mix.lock',
  '**/rebar.lock',
  '**/deps-lock.json',
  '**/gradle.lockfile',
  '**/*.gradle.lockfile',
  '**/maven-dependency-locks/**',
  '**/conan.lock',
  '**/Conan.lock',
  '**/vcpkg-lock.json',
  '**/spago.lock',
  '**/stack.yaml.lock',
  '**/cabal.project.freeze',
  '**/renv.lock',
  '**/packrat.lock',
  '**/Manifest.toml',
  '**/nimble.lock',
  '**/.terraform.lock.hcl',
  '**/Chart.lock',
  '**/flake.lock',
  '**/dub.selections.json',
  '**/opam.locked',
  '**/*.opam.locked',
] as const;

export const DEFAULT_CONFIG: AppConfig = {
  apiKeys: {
    anthropic: '',
    openai: '',
    google: '',
    xai: '',
    ollama: '',
    'lm-studio': '',
    groq: '',
  },
  llm: {
    provider: 'anthropic',
    model: 'claude-haiku-4-5-20251001', // Cost-optimized for multi-agent discussion (6x cheaper than Sonnet)
    temperature: 0.2,
    maxTokens: 16000, // Safety ceiling for all depth modes - depth modes control actual usage (2000/4500/8000)
  },
  agents: {
    // Enabled agents: business-analyst, sdet, developer-author, senior-architect, developer-reviewer
    // Remove agents from this list to disable them (e.g., for faster evaluation)
    enabled: [
      'business-analyst',
      'sdet',
      'developer-author',
      'senior-architect',
      'developer-reviewer',
    ],
    retries: 3, // Max discussion rounds (for backwards compatibility, overridden by maxRounds if set)
    timeout: 300000, // 5 minutes per agent
    minRounds: 2, // Minimum 2 rounds before allowing early convergence stop
    maxRounds: 3, // Maximum rounds: Round 1 (Initial) → Round 2+ (Discussion) → Final Round (Convergence)
    clarityThreshold: 0.85, // Stop early if 85% similarity between rounds (only after minRounds)
  },
  output: {
    directory: '.', // Current directory
    format: 'json',
    generateHtml: true, // Also generate report.html and index.html
  },
  tracing: {
    enabled: false,
    apiKey: '',
    project: 'codewave',
    endpoint: 'https://api.smith.langchain.com',
  },
  documentation: {
    enabled: true,
    patterns: ['README.md', 'docs/**/*.md', 'ARCHITECTURE.md', '**/*.md'],
    excludePatterns: ['node_modules/**', 'dist/**', '.git/**', 'coverage/**'],
    chunkSize: 1000,
  },
  staticAnalysis: {
    enabled: true,
    autoInstall: false,
    autoInstallSystemDeps: false,
    excludedPaths: [...STATIC_ANALYSIS_DEFAULT_EXCLUDED_PATHS],
    semgrep: {
      enabled: true,
      rules: ['auto'],
      timeout: 120000,
    },
    qlty: {
      enabled: true,
      timeout: 60000,
      smells: {
        enabled: true,
        timeout: 60000,
        includeDuplication: true,
      },
    },
    maxFindings: 500,
    minSeverity: 'warning',
  },
};

// For backwards compatibility
export const defaultConfig = DEFAULT_CONFIG;
