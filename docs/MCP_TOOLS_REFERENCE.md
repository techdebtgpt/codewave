# CodeWave MCP Tools Reference

Complete reference for all CodeWave MCP tools available in Claude Desktop.

## Table of Contents

- [Overview](#overview)
- [Tool Index](#tool-index)
- [Phase 0: Core Evaluation](#phase-0-core-evaluation)
  - [evaluate_commit](#evaluate_commit)
- [Phase 1: Configuration & Data Retrieval](#phase-1-configuration--data-retrieval)
  - [check_config](#check_config)
  - [list_evaluations](#list_evaluations)
  - [get_report](#get_report)
- [Phase 2: Analytics & OKR Generation](#phase-2-analytics--okr-generation)
  - [get_author_stats](#get_author_stats)
  - [generate_okr](#generate_okr)
- [Phase 3: Batch Operations & Export](#phase-3-batch-operations--export)
  - [batch_evaluate](#batch_evaluate)
  - [compare_commits](#compare_commits)
  - [get_team_stats](#get_team_stats)
  - [export_report](#export_report)
- [Error Handling](#error-handling)
- [Response Formats](#response-formats)

---

## Overview

CodeWave provides **10 production-ready MCP tools** organized into 4 phases:

| Tool | Phase | Purpose | Makes API Calls? | Requires Saved Evaluations? |
|------|-------|---------|------------------|----------------------------|
| `evaluate_commit` | 0 | Core evaluation using multi-agent AI | ✅ Yes | ❌ No |
| `check_config` | 1 | Verify CodeWave configuration | ❌ No | ❌ No |
| `list_evaluations` | 1 | Browse evaluation history | ❌ No | ✅ Yes |
| `get_report` | 1 | Get detailed commit report | ❌ No | ✅ Yes |
| `get_author_stats` | 2 | Analyze developer statistics | ❌ No | ✅ Yes |
| `generate_okr` | 2 | AI-powered OKR generation | ✅ Yes | ✅ Yes |
| `batch_evaluate` | 3 | Evaluate multiple commits | ✅ Yes | ❌ No |
| `compare_commits` | 3 | Compare two commit metrics | ❌ No | ✅ Yes |
| `get_team_stats` | 3 | Aggregate team statistics | ❌ No | ✅ Yes |
| `export_report` | 3 | Export report to file | ❌ No | ✅ Yes |

**Key Concepts:**

- **Makes API Calls**: Tools that call LLM APIs cost money and take longer (30-60 seconds)
- **Requires Saved Evaluations**: Tools that need evaluations saved with `save: true`
- **Phase 0**: Foundation - core evaluation functionality
- **Phase 1**: Read-only operations on config and saved data
- **Phase 2**: Analytics and AI-powered insights
- **Phase 3**: Batch operations and export functionality

---

## Tool Index

Quick navigation to tool documentation:

**Core:**
- [evaluate_commit](#evaluate_commit) - Evaluate a single commit with multi-agent AI

**Configuration:**
- [check_config](#check_config) - Check if configuration exists and is valid

**Data Retrieval:**
- [list_evaluations](#list_evaluations) - List past evaluations with filtering
- [get_report](#get_report) - Get detailed report for a commit

**Analytics:**
- [get_author_stats](#get_author_stats) - Get developer statistics
- [generate_okr](#generate_okr) - Generate OKRs with AI

**Batch Operations:**
- [batch_evaluate](#batch_evaluate) - Evaluate multiple commits
- [compare_commits](#compare_commits) - Compare metrics between commits
- [get_team_stats](#get_team_stats) - Get team-wide statistics
- [export_report](#export_report) - Export report to HTML/MD/JSON

---

## Phase 0: Core Evaluation

### evaluate_commit

Evaluate a git commit using CodeWave's multi-agent AI analysis system.

**Purpose:**
- Get comprehensive code quality assessment
- Identify technical debt and complexity issues
- Understand functional impact and test coverage
- Receive actionable recommendations from 5 specialized AI agents

**When to use:**
- You want to evaluate your latest work
- You need detailed analysis of a specific commit
- You're preparing for code review
- You want to track code quality over time

**⏱️ Typical Execution Time:** 30-60 seconds (varies by commit size and depth mode)

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `commit_hash` | string | ✅ Yes | - | Git commit hash (SHA, short SHA, or HEAD) |
| `repo_path` | string | ❌ No | current directory | Path to git repository |
| `depth` | string | ❌ No | `normal` | Analysis depth: `fast`, `normal`, or `deep` |
| `save` | boolean | ❌ No | `false` | Save results to `.evaluated-commits/` folder |
| `provider` | string | ❌ No | from config | LLM provider (anthropic, openai, google, groq, ollama, xai, lm-studio) |
| `api_key` | string | ❌ No | from config | API key for LLM provider |
| `model` | string | ❌ No | from config | Model name (e.g., claude-3-5-sonnet-20241022) |

**Important Notes:**
- Inline config requires **all three** parameters: `provider`, `api_key`, `model`
- Use `save: true` if you want to use analytics tools later (`get_author_stats`, `generate_okr`)
- `HEAD` evaluates the most recent commit
- Short commit hashes (7+ characters) are supported

#### Depth Modes

| Mode | Speed | Detail Level | Use Case |
|------|-------|--------------|----------|
| `fast` | ~20-30s | Quick overview | Quick checks, CI/CD |
| `normal` | ~30-45s | Standard analysis | Regular evaluation |
| `deep` | ~45-60s | Thorough review | Pre-merge, important changes |

#### Example Requests

**1. Basic evaluation (using config file):**
```json
{
  "commit_hash": "HEAD"
}
```

**2. Evaluation with save and depth:**
```json
{
  "commit_hash": "HEAD",
  "depth": "deep",
  "save": true
}
```

**3. Specific commit evaluation:**
```json
{
  "commit_hash": "1fac813",
  "save": true
}
```

**4. Inline configuration (no config file):**
```json
{
  "commit_hash": "HEAD",
  "provider": "google",
  "api_key": "your-google-api-key",
  "model": "gemini-2.0-flash-exp",
  "save": true
}
```

**5. Different repository:**
```json
{
  "commit_hash": "HEAD",
  "repo_path": "/path/to/other/repo"
}
```

#### Response Format

The response includes:

```typescript
{
  commitHash: string;          // Full commit SHA
  commitMessage: string;       // Commit message
  author: string;              // Commit author
  timestamp: string;           // ISO 8601 timestamp

  metrics: {
    overallScore: number;      // 0-10 overall quality score
    codeQuality: number;       // 0-10 code quality score
    complexity: number;        // 0-10 complexity score
    technicalDebt: number;     // 0-10 technical debt score
    testCoverage: number;      // 0-10 test coverage score
    functionalImpact: number;  // 0-10 functional impact score
  };

  agentSummaries: {
    [agentName: string]: {
      initialAssessment: string;
      concerns: string[];
      finalVerdict: string;
    };
  };

  concerns: string[];          // Critical issues identified
  recommendations: string[];   // Actionable recommendations

  // If save: true was used
  savedTo?: string;            // Path where results were saved
}
```

#### Example Response

```json
{
  "commitHash": "1fac813abc...",
  "commitMessage": "feat: Add user authentication module",
  "author": "John Doe",
  "timestamp": "2024-01-28T10:30:00Z",
  "metrics": {
    "overallScore": 8.5,
    "codeQuality": 9.0,
    "complexity": 7.5,
    "technicalDebt": 8.0,
    "testCoverage": 8.0,
    "functionalImpact": 9.0
  },
  "agentSummaries": {
    "Business Analyst": {
      "initialAssessment": "Authentication is a critical security feature...",
      "concerns": ["Missing rate limiting", "No password complexity rules"],
      "finalVerdict": "Solid foundation, needs security enhancements"
    }
  },
  "concerns": [
    "Missing rate limiting on login endpoint",
    "Password validation could be stronger"
  ],
  "recommendations": [
    "Implement rate limiting (max 5 attempts/min)",
    "Add password complexity requirements"
  ],
  "savedTo": ".evaluated-commits/1fac813abc-2024-01-28/"
}
```

---

## Phase 1: Configuration & Data Retrieval

### check_config

Check if CodeWave configuration exists and is valid.

**Purpose:**
- Verify configuration before running evaluations
- Diagnose configuration issues
- Check API key status
- See which agents are enabled

**When to use:**
- Before your first evaluation
- Troubleshooting setup issues
- Verifying API key is set correctly
- Checking which provider/model is configured

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `repo_path` | string | ❌ No | current directory | Path to repository |

#### Example Requests

**1. Check current directory config:**
```json
{}
```

**2. Check specific repository:**
```json
{
  "repo_path": "/path/to/repo"
}
```

#### Response Format

```typescript
{
  configExists: boolean;
  configPath?: string;
  provider?: string;           // e.g., "anthropic"
  model?: string;              // e.g., "claude-3-5-sonnet-20241022"
  apiKeyPresent: boolean;      // true if API key is set (never shows actual key)
  enabledAgents?: string[];    // e.g., ["BA", "DA", "DR", "SA", "QA"]
  error?: string;              // If config invalid or missing
}
```

#### Example Response

```json
{
  "configExists": true,
  "configPath": "/Users/john/projects/myapp/.codewave.config.json",
  "provider": "anthropic",
  "model": "claude-3-5-sonnet-20241022",
  "apiKeyPresent": true,
  "enabledAgents": ["BA", "DA", "DR", "SA", "QA"]
}
```

---

### list_evaluations

List all past commit evaluations with optional filtering.

**Purpose:**
- Browse evaluation history
- Find commits evaluated by specific authors
- Filter evaluations by date range
- Get quick overview of evaluated commits

**When to use:**
- You want to see what's been evaluated
- You're looking for a specific commit
- You want to filter by author or date
- You need commit hashes for other tools

**⚠️ Requirement:** Evaluations must have been saved with `save: true`

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `repo_path` | string | ❌ No | current directory | Path to repository |
| `author` | string | ❌ No | - | Filter by author (case-insensitive partial match) |
| `since` | string | ❌ No | - | Only evaluations after this date (ISO format: YYYY-MM-DD) |
| `limit` | number | ❌ No | `20` | Maximum results (max: 100) |

#### Example Requests

**1. List recent evaluations:**
```json
{
  "limit": 10
}
```

**2. Filter by author:**
```json
{
  "author": "john",
  "limit": 20
}
```

**3. Filter by date:**
```json
{
  "since": "2024-01-01",
  "limit": 50
}
```

**4. Combined filters:**
```json
{
  "author": "sarah",
  "since": "2024-01-15",
  "limit": 30
}
```

#### Response Format

```typescript
{
  totalFound: number;
  evaluations: Array<{
    commitHash: string;
    shortHash: string;         // First 7 characters
    author: string;
    date: string;              // ISO 8601
    message: string;
    overallScore: number;      // 0-10
    codeQuality: number;
    complexity: number;
    technicalDebt: number;
    testCoverage: number;
    functionalImpact: number;
  }>;
}
```

#### Example Response

```json
{
  "totalFound": 15,
  "evaluations": [
    {
      "commitHash": "1fac813abc123...",
      "shortHash": "1fac813",
      "author": "John Doe",
      "date": "2024-01-28T10:30:00Z",
      "message": "feat: Add user authentication",
      "overallScore": 8.5,
      "codeQuality": 9.0,
      "complexity": 7.5,
      "technicalDebt": 8.0,
      "testCoverage": 8.0,
      "functionalImpact": 9.0
    }
  ]
}
```

---

### get_report

Get detailed evaluation report for a specific commit.

**Purpose:**
- Retrieve full evaluation data
- Review agent summaries and discussions
- Access concerns and recommendations
- Export data for analysis

**When to use:**
- You need detailed information about a commit
- You want to see agent reasoning
- You need to review concerns
- You want full metrics and summaries

**⚠️ Requirement:** Commit must have been evaluated with `save: true`

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `commit_hash` | string | ✅ Yes | - | Commit hash (supports partial match: 4-40 characters) |
| `repo_path` | string | ❌ No | current directory | Path to repository |
| `format` | string | ❌ No | `summary` | Detail level: `metrics_only`, `summary`, or `full` |

#### Format Modes

| Mode | Includes | Use Case |
|------|----------|----------|
| `metrics_only` | Just numeric scores | Quick comparison, data analysis |
| `summary` | Metrics + agent summaries + concerns | Standard use case |
| `full` | Everything (including raw conversation data) | Deep analysis, debugging |

#### Example Requests

**1. Get summary report:**
```json
{
  "commit_hash": "1fac813"
}
```

**2. Get full report:**
```json
{
  "commit_hash": "1fac813",
  "format": "full"
}
```

**3. Get metrics only:**
```json
{
  "commit_hash": "HEAD~1",
  "format": "metrics_only"
}
```

#### Response Format

See [evaluate_commit Response Format](#response-format) for full structure.

---

## Phase 2: Analytics & OKR Generation

### get_author_stats

Get aggregated code quality statistics for a specific developer.

**Purpose:**
- Analyze developer performance over time
- Identify strengths and weaknesses
- Track improvement trends
- Generate data-driven insights

**When to use:**
- Performance reviews
- Developer coaching
- Team retrospectives
- Identifying training needs

**⚠️ Requirement:** Author must have evaluated commits with `save: true`

**⏱️ Execution Time:** < 1 second (no API calls)

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `author` | string | ✅ Yes | - | Author name (case-insensitive partial match) |
| `repo_path` | string | ❌ No | current directory | Path to repository |
| `since` | string | ❌ No | - | Only include evaluations after this date (YYYY-MM-DD) |
| `limit` | number | ❌ No | `50` | Maximum commits to analyze |

#### Example Requests

**1. Get author stats:**
```json
{
  "author": "john"
}
```

**2. With date filter:**
```json
{
  "author": "sarah",
  "since": "2024-01-01"
}
```

**3. Limited analysis:**
```json
{
  "author": "john",
  "limit": 20
}
```

#### Response Format

```typescript
{
  author: string;
  commitsAnalyzed: number;
  dateRange: {
    start: string;
    end: string;
  };

  averageMetrics: {
    overallScore: number;
    codeQuality: number;
    complexity: number;
    technicalDebt: number;
    testCoverage: number;
    functionalImpact: number;
  };

  trend: "improving" | "declining" | "stable";

  strengths: string[];         // Top 3 strengths
  weaknesses: string[];        // Top 3 weaknesses

  topCommits: Array<{          // Best 5 commits
    hash: string;
    score: number;
    message: string;
  }>;
}
```

#### Trend Calculation

- **Improving**: Recent commits (last 50%) score higher than older commits
- **Declining**: Recent commits score lower than older commits
- **Stable**: No significant change (< 0.5 point difference)
- Requires at least 4 commits for trend analysis

#### Example Response

```json
{
  "author": "John Doe",
  "commitsAnalyzed": 25,
  "dateRange": {
    "start": "2024-01-01",
    "end": "2024-01-28"
  },
  "averageMetrics": {
    "overallScore": 8.2,
    "codeQuality": 8.5,
    "complexity": 7.8,
    "technicalDebt": 8.0,
    "testCoverage": 7.5,
    "functionalImpact": 8.7
  },
  "trend": "improving",
  "strengths": [
    "Consistently high code quality scores (avg 8.5/10)",
    "Strong functional impact (avg 8.7/10)",
    "Good technical debt management"
  ],
  "weaknesses": [
    "Test coverage could be improved (avg 7.5/10)",
    "Occasional complexity spikes in large features"
  ],
  "topCommits": [
    {
      "hash": "abc123",
      "score": 9.2,
      "message": "feat: Add user dashboard with tests"
    }
  ]
}
```

---

### generate_okr

Generate personalized OKRs (Objectives and Key Results) and improvement action plan for a developer using AI.

**Purpose:**
- Create data-driven growth objectives
- Identify specific areas for improvement
- Generate actionable 3/6/12-month goals
- Provide personalized development roadmap

**When to use:**
- Quarterly planning
- Performance reviews
- Career development planning
- Team goal setting

**⚠️ Requirements:**
- Author must have evaluated commits with `save: true`
- Valid configuration with API key (or use inline config)

**⏱️ Typical Execution Time:** 10-30 seconds (makes API calls)

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `author` | string | ✅ Yes | - | Author name to generate OKRs for |
| `repo_path` | string | ❌ No | current directory | Path to repository |
| `since` | string | ❌ No | - | Only include evaluations after this date |
| `save` | boolean | ❌ No | `true` | Save OKRs to `.evaluated-commits/.okrs/` folder |
| `provider` | string | ❌ No | from config | LLM provider (for inline config) |
| `api_key` | string | ❌ No | from config | API key (for inline config) |
| `model` | string | ❌ No | from config | Model name (for inline config) |

#### Example Requests

**1. Generate OKRs (using config):**
```json
{
  "author": "john"
}
```

**2. With date filter and no save:**
```json
{
  "author": "sarah",
  "since": "2024-01-01",
  "save": false
}
```

**3. Inline configuration:**
```json
{
  "author": "john",
  "provider": "anthropic",
  "api_key": "your-api-key",
  "model": "claude-3-5-sonnet-20241022"
}
```

#### Response Format

```typescript
{
  author: string;
  generatedAt: string;         // ISO 8601 timestamp
  basedOnCommits: number;

  strongPoints: string[];      // Top strengths
  weakPoints: string[];        // Areas for improvement
  knowledgeGaps: string[];     // Learning opportunities

  okr3Month: {
    objective: string;
    keyResults: string[];      // 3-4 measurable key results
  };

  okr6Month: {
    objective: string;
    keyResults: string[];
  };

  okr12Month: {
    objective: string;
    keyResults: string[];
  };

  actionPlan: Array<{
    priority: "high" | "medium" | "low";
    action: string;
    timeline: string;
    resources: string[];
  }>;

  savedTo?: string;            // If save: true
}
```

#### Example Response

```json
{
  "author": "John Doe",
  "generatedAt": "2024-01-28T15:00:00Z",
  "basedOnCommits": 25,
  "strongPoints": [
    "Excellent code quality and maintainability",
    "Strong architectural thinking",
    "Good documentation practices"
  ],
  "weakPoints": [
    "Test coverage needs improvement",
    "Occasionally high complexity in large features"
  ],
  "knowledgeGaps": [
    "Test-driven development practices",
    "Refactoring techniques for complex code"
  ],
  "okr3Month": {
    "objective": "Establish comprehensive testing practices",
    "keyResults": [
      "Achieve 80%+ test coverage on all new code",
      "Complete TDD fundamentals course",
      "Write tests before implementation for all new features"
    ]
  },
  "okr6Month": {
    "objective": "Master code complexity management",
    "keyResults": [
      "Reduce average complexity score from 7.8 to 8.5+",
      "Complete refactoring patterns training",
      "Break down all features into smaller components (<200 lines)"
    ]
  },
  "okr12Month": {
    "objective": "Become technical leader in testing and clean code",
    "keyResults": [
      "Mentor 2-3 team members on testing practices",
      "Achieve consistent 9.0+ overall quality scores",
      "Lead testing strategy initiative for team"
    ]
  },
  "actionPlan": [
    {
      "priority": "high",
      "action": "Complete comprehensive TDD course",
      "timeline": "Next 2 weeks",
      "resources": ["Test-Driven Development by Example (Kent Beck)", "Udemy TDD course"]
    }
  ],
  "savedTo": ".evaluated-commits/.okrs/john-doe-2024-01-28.json"
}
```

---

## Phase 3: Batch Operations & Export

### batch_evaluate

Evaluate multiple commits in a single call.

**Purpose:**
- Build evaluation history quickly
- Evaluate recent work batch
- Analyze multiple commits for trends
- Efficient API usage for multiple evaluations

**When to use:**
- Setting up CodeWave for existing project
- Analyzing sprint or milestone
- Building historical data
- Evaluating recent work batch

**⏱️ Execution Time:** ~30-60 seconds per commit (runs sequentially)

**⚠️ Limits:** Maximum 10 commits per batch

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `commits` | string | ✅ Yes | - | "last:N" or comma-separated hashes (e.g., "abc123,def456,HEAD") |
| `repo_path` | string | ❌ No | current directory | Path to git repository |
| `depth` | string | ❌ No | `normal` | Analysis depth: `fast`, `normal`, or `deep` |
| `save` | boolean | ❌ No | `true` | Save evaluation results |
| `provider` | string | ❌ No | from config | LLM provider (for inline config) |
| `api_key` | string | ❌ No | from config | API key (for inline config) |
| `model` | string | ❌ No | from config | Model name (for inline config) |

#### Batch Syntax

**Option 1: "last:N" syntax**
```json
{
  "commits": "last:5"
}
```
Evaluates the last 5 commits from HEAD.

**Option 2: Comma-separated hashes**
```json
{
  "commits": "abc123,def456,HEAD,HEAD~1"
}
```

#### Example Requests

**1. Evaluate last 5 commits:**
```json
{
  "commits": "last:5"
}
```

**2. Specific commits with fast mode:**
```json
{
  "commits": "1fac813,abc123,def456",
  "depth": "fast"
}
```

**3. Maximum batch:**
```json
{
  "commits": "last:10",
  "depth": "fast",
  "save": true
}
```

#### Response Format

```typescript
{
  totalCommits: number;
  successful: number;
  failed: number;

  results: Array<{
    commitHash: string;
    success: boolean;
    error?: string;
    metrics?: {
      overallScore: number;
      codeQuality: number;
      complexity: number;
      technicalDebt: number;
      testCoverage: number;
      functionalImpact: number;
    };
  }>;

  summary: {
    averageScore: number;
    highestScore: number;
    lowestScore: number;
    totalDuration: number;      // seconds
  };
}
```

---

### compare_commits

Compare metrics between two commits to show improvement or regression.

**Purpose:**
- Track code quality changes
- Compare before/after refactoring
- Identify improvements or regressions
- Validate that changes improved quality

**When to use:**
- After refactoring
- Comparing feature branches
- Tracking quality trends
- Code review validation

**⚠️ Requirement:** Both commits must have been evaluated with `save: true`

**⏱️ Execution Time:** < 1 second (no API calls)

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `commit_a` | string | ✅ Yes | - | First commit (baseline) - supports partial match |
| `commit_b` | string | ✅ Yes | - | Second commit (to compare) - supports partial match |
| `repo_path` | string | ❌ No | current directory | Path to repository |

#### Example Requests

**1. Compare two commits:**
```json
{
  "commit_a": "1fac813",
  "commit_b": "abc123"
}
```

**2. Compare HEAD with previous:**
```json
{
  "commit_a": "HEAD~1",
  "commit_b": "HEAD"
}
```

#### Response Format

```typescript
{
  commitA: {
    hash: string;
    message: string;
    author: string;
    date: string;
  };

  commitB: {
    hash: string;
    message: string;
    author: string;
    date: string;
  };

  comparison: {
    overallScore: {
      commitA: number;
      commitB: number;
      diff: number;              // Positive = improvement
      change: "improved" | "declined" | "unchanged";
    };
    codeQuality: { /* same structure */ };
    complexity: { /* same structure */ };
    technicalDebt: { /* same structure */ };
    testCoverage: { /* same structure */ };
    functionalImpact: { /* same structure */ };
  };

  summary: string;               // Human-readable summary
}
```

#### Example Response

```json
{
  "commitA": {
    "hash": "1fac813",
    "message": "Initial implementation",
    "author": "John Doe",
    "date": "2024-01-20"
  },
  "commitB": {
    "hash": "abc123",
    "message": "Refactor with tests",
    "author": "John Doe",
    "date": "2024-01-28"
  },
  "comparison": {
    "overallScore": {
      "commitA": 7.5,
      "commitB": 8.8,
      "diff": +1.3,
      "change": "improved"
    },
    "testCoverage": {
      "commitA": 6.0,
      "commitB": 9.0,
      "diff": +3.0,
      "change": "improved"
    }
  },
  "summary": "Commit B shows significant improvement (+1.3 overall). Notable gains in test coverage (+3.0) and complexity management."
}
```

---

### get_team_stats

Get aggregated code quality statistics for all authors in a repository.

**Purpose:**
- Team-wide performance overview
- Identify high/low performers
- Track team quality trends
- Resource allocation planning

**When to use:**
- Team retrospectives
- Sprint reviews
- Identifying training needs
- Resource planning

**⚠️ Requirement:** Team members must have evaluated commits with `save: true`

**⏱️ Execution Time:** < 1 second (no API calls)

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `repo_path` | string | ❌ No | current directory | Path to repository |
| `since` | string | ❌ No | - | Only include evaluations after this date (YYYY-MM-DD) |
| `limit` | number | ❌ No | `10` | Maximum number of authors to return |

#### Example Requests

**1. Get team stats:**
```json
{}
```

**2. With date filter:**
```json
{
  "since": "2024-01-01"
}
```

**3. Top 5 contributors:**
```json
{
  "limit": 5
}
```

#### Response Format

```typescript
{
  totalAuthors: number;
  totalCommitsAnalyzed: number;
  dateRange: {
    start: string;
    end: string;
  };

  teamAverages: {
    overallScore: number;
    codeQuality: number;
    complexity: number;
    technicalDebt: number;
    testCoverage: number;
    functionalImpact: number;
  };

  authors: Array<{
    author: string;
    commitCount: number;
    averageScore: number;
    trend: "improving" | "declining" | "stable";
    metrics: { /* same structure as teamAverages */ };
  }>;

  rankings: {
    byCommitCount: string[];   // Author names sorted by commit count
    byQuality: string[];        // Author names sorted by quality score
  };
}
```

#### Example Response

```json
{
  "totalAuthors": 5,
  "totalCommitsAnalyzed": 87,
  "dateRange": {
    "start": "2024-01-01",
    "end": "2024-01-28"
  },
  "teamAverages": {
    "overallScore": 8.1,
    "codeQuality": 8.3,
    "complexity": 7.9,
    "technicalDebt": 8.0,
    "testCoverage": 7.8,
    "functionalImpact": 8.4
  },
  "authors": [
    {
      "author": "John Doe",
      "commitCount": 25,
      "averageScore": 8.5,
      "trend": "improving",
      "metrics": {
        "overallScore": 8.5,
        "codeQuality": 8.8,
        "complexity": 8.2,
        "technicalDebt": 8.3,
        "testCoverage": 8.0,
        "functionalImpact": 8.9
      }
    }
  ],
  "rankings": {
    "byCommitCount": ["John Doe", "Sarah Smith", "Mike Johnson"],
    "byQuality": ["Sarah Smith", "John Doe", "Mike Johnson"]
  }
}
```

---

### export_report

Export evaluation report to a file in HTML, Markdown, or JSON format.

**Purpose:**
- Save reports for later review
- Share reports with team
- Archive evaluation data
- Integrate with external tools

**When to use:**
- Creating documentation
- Sharing with non-technical stakeholders
- Archiving important evaluations
- Integrating with CI/CD pipelines

**⚠️ Requirement:** Commit must have been evaluated with `save: true`

**⏱️ Execution Time:** < 1 second (no API calls)

#### Parameters

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| `commit_hash` | string | ✅ Yes | - | Commit hash to export (supports partial match) |
| `output_path` | string | ✅ Yes | - | File path where report will be saved |
| `format` | string | ❌ No | `html` | Output format: `html`, `md`, or `json` |
| `repo_path` | string | ❌ No | current directory | Path to repository |

#### Export Formats

| Format | Extension | Description | Use Case |
|--------|-----------|-------------|----------|
| `html` | .html | Interactive HTML with styling | Sharing with stakeholders, web viewing |
| `md` | .md | Markdown format | Documentation, GitHub/GitLab |
| `json` | .json | Structured JSON data | Programmatic access, data analysis |

#### Example Requests

**1. Export to HTML:**
```json
{
  "commit_hash": "1fac813",
  "output_path": "/tmp/report.html"
}
```

**2. Export to Markdown:**
```json
{
  "commit_hash": "HEAD",
  "output_path": "./docs/evaluation.md",
  "format": "md"
}
```

**3. Export to JSON:**
```json
{
  "commit_hash": "abc123",
  "output_path": "./reports/commit-abc123.json",
  "format": "json"
}
```

#### Response Format

```typescript
{
  success: boolean;
  outputPath: string;
  format: string;
  fileSize: number;            // bytes
  commitHash: string;
}
```

#### Example Response

```json
{
  "success": true,
  "outputPath": "/tmp/report.html",
  "format": "html",
  "fileSize": 45678,
  "commitHash": "1fac813abc123..."
}
```

---

## Error Handling

CodeWave MCP tools use a sophisticated error classification system.

### Error Types

| Error Type | Cause | How to Fix |
|------------|-------|------------|
| `API_KEY_ERROR` | Invalid or missing API key | Check configuration, verify API key is valid |
| `RATE_LIMIT_ERROR` | Too many API requests | Wait and retry, or use different provider |
| `NETWORK_ERROR` | Network connectivity issues | Check internet connection, verify provider URL |
| `MODEL_NOT_FOUND` | Invalid model name | Check model name spelling, verify provider supports model |
| `GIT_ERROR` | Git operation failed | Verify commit hash, check repository status |
| `TOKEN_LIMIT_ERROR` | Input too large for model | Use smaller commits, or switch to model with larger context |
| `UNKNOWN_ERROR` | Unexpected error | Check logs, report issue if persistent |

### Error Response Format

When a tool fails, it returns:

```typescript
{
  isError: true;
  errorType: string;           // One of the error types above
  message: string;             // Human-readable error message
  suggestion: string;          // Actionable suggestion to fix
  details?: any;               // Additional context (if available)
}
```

### Example Error Response

```json
{
  "isError": true,
  "errorType": "API_KEY_ERROR",
  "message": "API key is invalid or missing",
  "suggestion": "Run 'codewave config --init' to set up your API key, or pass provider/api_key/model inline",
  "details": {
    "provider": "anthropic",
    "keyLength": 0
  }
}
```

---

## Response Formats

### Success Response

All successful tool calls return:

```typescript
{
  content: Array<{
    type: "text";
    text: string;              // JSON-encoded result
  }>;
  isError?: false;
}
```

The `text` field contains JSON with the tool-specific data.

### Error Response

Failed tool calls return:

```typescript
{
  content: Array<{
    type: "text";
    text: string;              // JSON-encoded error
  }>;
  isError: true;
}
```

---

## Additional Notes

### Saving Evaluations

Several tools require evaluations to be saved with `save: true`:
- `list_evaluations`
- `get_report`
- `get_author_stats`
- `generate_okr`
- `compare_commits`
- `get_team_stats`
- `export_report`

**Where evaluations are saved:**
```
.evaluated-commits/
├── 1fac813abc-2024-01-28/
│   ├── results.json
│   ├── report.html
│   └── conversation-transcript.md
├── abc123def-2024-01-27/
│   └── ...
└── index.json               # Fast lookup index
```

### API Costs

Tools that make API calls (and cost money):
- `evaluate_commit`: 1 evaluation = ~5-10 API calls
- `batch_evaluate`: N evaluations = ~(5-10 * N) API calls
- `generate_okr`: 1 OKR generation = ~3-5 API calls

All other tools read from saved data and make no API calls.

### Performance Tips

1. **Use `fast` mode** for quick checks and CI/CD
2. **Save evaluations** (`save: true`) to enable analytics
3. **Batch evaluate** instead of individual calls when possible
4. **Filter by date** (`since` parameter) to reduce processing time
5. **Use partial hashes** (7+ characters) for faster lookups

---

## See Also

- [MCP Setup Guide](./MCP_SETUP.md) - Installation and configuration
- [MCP Examples](./MCP_EXAMPLES.md) - Practical workflows and examples
- [Configuration Guide](./CONFIGURATION.md) - Detailed configuration options
- [Quick Reference](./QUICK_REFERENCE.md) - Fast command lookup

---

**Last Updated**: 2026-01-28
**CodeWave Version**: 0.1.11+
