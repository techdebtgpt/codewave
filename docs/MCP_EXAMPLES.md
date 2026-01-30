# CodeWave MCP Examples

Practical examples and workflows for using CodeWave with Claude Desktop.

## Table of Contents

- [Getting Started (5 Minutes)](#getting-started-5-minutes)
- [Example Conversations](#example-conversations)
  - [Scenario 1: Quick Commit Check](#scenario-1-quick-commit-check)
  - [Scenario 2: Building Evaluation History](#scenario-2-building-evaluation-history)
  - [Scenario 3: Author Analysis](#scenario-3-author-analysis)
  - [Scenario 4: Generate OKRs](#scenario-4-generate-okrs)
  - [Scenario 5: Compare Commits](#scenario-5-compare-commits)
- [Step-by-Step Workflows](#step-by-step-workflows)
  - [Workflow 1: Single Commit Deep Dive](#workflow-1-single-commit-deep-dive)
  - [Workflow 2: Building Evaluation History](#workflow-2-building-evaluation-history)
  - [Workflow 3: Author Analysis](#workflow-3-author-analysis)
  - [Workflow 4: Team Analysis](#workflow-4-team-analysis)
  - [Workflow 5: CI/CD Integration](#workflow-5-cicd-integration)
- [Advanced Usage Patterns](#advanced-usage-patterns)
- [Tips and Tricks](#tips-and-tricks)

---

## Getting Started (5 Minutes)

This quick guide gets you evaluating commits in Claude Desktop.

### Prerequisites

1. **Setup complete**: Follow [MCP_SETUP.md](./MCP_SETUP.md) first
2. **In a git repository**: Navigate to a repo with commits
3. **Configuration ready**: Run `codewave config --init` if needed

### Your First Evaluation

Open Claude Desktop and start a new conversation:

```
You: "Check my CodeWave configuration"
```

**Claude will:**
- Use the `check_config` tool
- Show your provider, model, and API key status
- Confirm everything is ready

Then ask:

```
You: "Evaluate my last commit"
```

**Claude will:**
- Use the `evaluate_commit` tool with `commit_hash: HEAD`
- Wait 30-60 seconds for evaluation
- Show you:
  - Commit hash and message
  - Overall quality score (0-10)
  - Breakdown of metrics
  - Agent summaries
  - Concerns and recommendations

**Example response from Claude:**

> I've evaluated your commit `1fac813` ("feat: Add user authentication module").
>
> **Overall Score: 8.5/10**
>
> Here's the breakdown:
> - Code Quality: 9.0/10 - Excellent structure and readability
> - Complexity: 7.5/10 - Some complex authentication logic
> - Technical Debt: 8.0/10 - Minimal debt introduced
> - Test Coverage: 8.0/10 - Good test coverage
> - Functional Impact: 9.0/10 - Critical security feature
>
> **Concerns identified:**
> 1. Missing rate limiting on login endpoint
> 2. Password validation could be stronger
>
> **Recommendations:**
> 1. Implement rate limiting (max 5 attempts/min)
> 2. Add password complexity requirements

### What to Do Next

- **Save your evaluation**: Ask "Evaluate my last 5 commits and save them" to build history
- **Analyze patterns**: Ask "Show me my code quality statistics"
- **Get detailed report**: Ask "Show me a detailed report for commit abc123"
- **Generate OKRs**: Ask "Generate OKRs for me based on my commits"

---

## Example Conversations

Real conversations showing how to use CodeWave tools naturally with Claude Desktop.

### Scenario 1: Quick Commit Check

**Goal**: Quickly evaluate recent work before pushing.

```
You: "I just finished implementing user authentication. Can you evaluate
     my last commit and tell me if it's ready to push?"

Claude: "I'll evaluate your latest commit for you."

[Calls evaluate_commit with commit_hash: HEAD]

Claude: "I've reviewed commit 1fac813 'feat: Add user authentication module'.

Overall, this is solid work with a score of 8.5/10. Here's what stands out:

**Strengths:**
- Excellent code structure and readability (9.0/10)
- Good test coverage (8.0/10)
- Critical functionality properly implemented

**Areas to address before pushing:**
1. **Security**: Missing rate limiting on the login endpoint - this is a
   critical security concern for production
2. **Password validation**: Current regex allows weak passwords

**My recommendation:**
Add rate limiting and strengthen password validation before pushing.
These are security-critical features that should be in place from day one.

Would you like me to suggest specific implementations for these fixes?"

You: "Yes, please suggest how to implement rate limiting"

Claude: [Provides implementation suggestions...]
```

**Key Points:**
- Natural conversation flow
- Claude interprets results and provides context
- Can ask follow-up questions
- Gets actionable advice, not just metrics

---

### Scenario 2: Building Evaluation History

**Goal**: Create evaluation history for a project.

```
You: "I want to build up evaluation history for our project. Can you
     evaluate my last 10 commits and save them?"

Claude: "I'll evaluate your last 10 commits and save the results for
         future analysis."

[Calls batch_evaluate with commits: "last:10", save: true]

Claude: "I've completed evaluating your last 10 commits. Here's the summary:

**Results:**
- Successfully evaluated: 10/10 commits
- Average quality score: 8.2/10
- Date range: Jan 15 - Jan 28, 2024
- Total evaluation time: 8 minutes

**Quality Distribution:**
- Excellent (9.0+): 2 commits
- Good (8.0-8.9): 5 commits
- Fair (7.0-7.9): 3 commits
- Needs improvement (<7.0): 0 commits

**Highest scoring commit:**
- abc123 (9.2/10): 'feat: Add comprehensive test suite'

**Trends observed:**
Your code quality has been improving over this period. Recent commits
show better test coverage and lower complexity.

All results are now saved to .evaluated-commits/ and you can use tools
like get_author_stats and generate_okr for deeper analysis."

You: "Great! Can you show me my overall statistics?"

Claude: [Calls get_author_stats...]
```

**Key Points:**
- Batch operations save time
- Results automatically saved for later use
- Claude provides interpretive summary
- Can immediately follow up with analytics

---

### Scenario 3: Author Analysis

**Goal**: Understand a developer's performance patterns.

```
You: "Can you analyze John's code quality statistics?"

Claude: "I'll analyze John's commit history and show you his performance
         statistics."

[Calls get_author_stats with author: "john"]

Claude: "Here's John's code quality analysis based on 25 evaluated commits
         from Jan 1-28, 2024:

**Overall Performance:**
- Average Quality Score: 8.2/10
- Trend: **Improving** ↗
- Total Commits Analyzed: 25

**Strengths:**
1. Consistently high code quality (avg 8.5/10)
2. Strong functional impact (avg 8.7/10)
3. Good technical debt management

**Areas for Improvement:**
1. Test coverage could be improved (avg 7.5/10)
2. Occasional complexity spikes in large features

**Top Commits:**
1. abc123 (9.2): 'feat: Add user dashboard with tests'
2. def456 (9.0): 'refactor: Simplify authentication flow'
3. ghi789 (8.9): 'feat: Implement caching layer'

**Trend Analysis:**
John's recent commits (last 12) average 8.6/10 compared to 7.9/10 for
earlier commits, showing clear improvement. The main driver is better
test coverage in recent work.

**Recommendation:**
John is doing well overall and trending positively. Focus areas for growth
would be maintaining test coverage across all features and breaking down
complex features into smaller, more manageable commits."

You: "This is great for his upcoming performance review. Can you generate
      personalized OKRs for him?"

Claude: [Calls generate_okr with author: "john"...]
```

**Key Points:**
- Comprehensive performance overview
- Identifies specific patterns
- Trend analysis shows improvement
- Natural follow-up to OKR generation

---

### Scenario 4: Generate OKRs

**Goal**: Create data-driven development goals.

```
You: "Generate personalized OKRs for Sarah based on her commit history"

Claude: "I'll analyze Sarah's commits and generate personalized OKRs
         and an action plan."

[Calls generate_okr with author: "sarah", save: true]

Claude: "I've generated personalized OKRs for Sarah based on 18 evaluated
         commits. Here's the development plan:

**Strong Points:**
- Exceptional test coverage (avg 9.2/10)
- Clean, maintainable code
- Good documentation practices

**Areas for Growth:**
- Occasional high complexity in data processing
- Could improve architectural planning for large features

**3-Month OKR: Master Complex System Design**

Objective: Develop skills to handle complex features with low complexity scores

Key Results:
1. Reduce average complexity score from 7.5 to 8.5+
2. Complete 'Refactoring' and 'Clean Architecture' courses
3. Break down all features >300 lines into smaller modules
4. Get 2+ architectural design reviews from senior engineers

**6-Month OKR: Become Technical Leader in Testing**

Objective: Leverage testing expertise to mentor team

Key Results:
1. Mentor 2-3 team members on testing practices
2. Lead testing strategy initiative for the team
3. Achieve consistent 9.5+ test coverage scores
4. Deliver testing best practices workshop

**12-Month OKR: Senior Engineer Excellence**

Objective: Demonstrate senior-level technical leadership

Key Results:
1. Maintain 9.0+ overall quality across all commits
2. Lead 2+ major architectural initiatives
3. Mentor 5+ junior/mid-level developers
4. Contribute to engineering standards documentation

**Action Plan (Prioritized):**

HIGH PRIORITY (Next 2 weeks):
- Enroll in 'Refactoring' course (Martin Fowler)
- Schedule architectural design review session with tech lead
- Resources: Refactoring book, team design review schedule

MEDIUM PRIORITY (Next month):
- Start breaking down large features (identify 3 candidates)
- Begin mentoring relationship with 2 team members
- Resources: Mentorship program guidelines

LOW PRIORITY (Next quarter):
- Prepare testing workshop outline
- Document personal best practices
- Resources: Internal wiki, past workshop examples

I've saved this OKR plan to .evaluated-commits/.okrs/sarah-2024-01-28.json
for future reference."

You: "Excellent! Can you help me schedule these milestones?"

Claude: [Provides scheduling suggestions...]
```

**Key Points:**
- Data-driven, personalized goals
- Builds on strengths, addresses weaknesses
- Actionable timeline with resources
- Saved for performance tracking

---

### Scenario 5: Compare Commits

**Goal**: Validate that refactoring improved code quality.

```
You: "I just refactored the authentication module. Can you compare commit
     1fac813 (before) with commit abc123 (after) to see if quality improved?"

Claude: "I'll compare those two commits to show how the refactoring
         affected code quality."

[Calls compare_commits with commit_a: "1fac813", commit_b: "abc123"]

Claude: "Here's the comparison of your refactoring work:

**Baseline (1fac813): 'Initial authentication implementation'**
- Overall Score: 7.5/10
- Date: Jan 20, 2024

**After Refactoring (abc123): 'Refactor authentication with tests'**
- Overall Score: 8.8/10
- Date: Jan 28, 2024

**Changes:**

✅ **Significant Improvements:**
1. Overall Score: +1.3 points (7.5 → 8.8) ⬆
2. Test Coverage: +3.0 points (6.0 → 9.0) ⬆⬆
3. Complexity: +1.0 points (7.5 → 8.5) ⬆
4. Technical Debt: +0.8 points (7.5 → 8.3) ⬆

⚖️ **No Change:**
- Functional Impact: 9.0/10 (maintained)

**Summary:**
Your refactoring was highly successful! The biggest improvement was in
test coverage (+3.0 points), which is exactly what good refactoring
achieves. You also managed to reduce complexity while maintaining all
functionality.

**Key Achievements:**
- Added comprehensive tests without changing behavior
- Simplified complex authentication logic
- Reduced technical debt
- Improved maintainability

This is a great example of refactoring done right. The code is now
significantly more maintainable and testable."

You: "Thanks! Should I merge this to main?"

Claude: "Absolutely! This is a clear improvement across all metrics..."
```

**Key Points:**
- Validates refactoring efforts
- Shows specific improvements
- Identifies what worked well
- Provides confidence to merge

---

## Step-by-Step Workflows

Detailed workflows for common use cases.

### Workflow 1: Single Commit Deep Dive

**Goal**: Get comprehensive analysis of a specific commit.

**Steps:**

1. **Verify configuration**:
   ```
   "Check my CodeWave configuration"
   ```

2. **Evaluate with save enabled**:
   ```
   "Evaluate commit 1fac813 with deep analysis and save the results"
   ```

   Claude will call: `evaluate_commit` with `depth: "deep"`, `save: true`

3. **Get detailed report**:
   ```
   "Show me the full detailed report for commit 1fac813"
   ```

   Claude will call: `get_report` with `format: "full"`

4. **Export for sharing**:
   ```
   "Export that evaluation to HTML at ./reports/auth-module-review.html"
   ```

   Claude will call: `export_report` with `format: "html"`

**Use Case**: Code review preparation, documentation, important feature evaluation

---

### Workflow 2: Building Evaluation History

**Goal**: Create evaluation baseline for a project.

**Steps:**

1. **Evaluate recent commits**:
   ```
   "Evaluate my last 20 commits and save them all"
   ```

   Claude will call: `batch_evaluate` with `commits: "last:20"`, `save: true`

2. **Verify evaluations were saved**:
   ```
   "List all my evaluations"
   ```

   Claude will call: `list_evaluations`

3. **Filter by specific author**:
   ```
   "Show me only evaluations by John from the last month"
   ```

   Claude will call: `list_evaluations` with `author: "john"`, `since: "[date]"`

4. **Get individual reports**:
   ```
   "Show me the detailed report for the highest scoring commit"
   ```

   Claude will call: `get_report` with the specific commit hash

**Use Case**: Project onboarding, establishing quality baseline, historical analysis

---

### Workflow 3: Author Analysis

**Goal**: Comprehensive developer performance review.

**Steps:**

1. **Ensure author has evaluated commits**:
   ```
   "List all evaluations by Sarah"
   ```

   If empty, evaluate their commits first:
   ```
   "Evaluate the last 15 commits by Sarah and save them"
   ```

2. **Get author statistics**:
   ```
   "Show me Sarah's code quality statistics"
   ```

   Claude will call: `get_author_stats` with `author: "sarah"`

3. **Review strengths and weaknesses**:
   Ask Claude to elaborate on specific findings:
   ```
   "What does the 'improving' trend mean for Sarah?"
   ```
   ```
   "Can you explain Sarah's test coverage weakness in more detail?"
   ```

4. **Generate personalized OKRs**:
   ```
   "Generate development goals and OKRs for Sarah"
   ```

   Claude will call: `generate_okr` with `author: "sarah"`

5. **Export OKRs for review meeting**:
   ```
   "Can you summarize Sarah's OKRs in a format I can use for her review?"
   ```

**Use Case**: Performance reviews, 1:1 meetings, career development planning

---

### Workflow 4: Team Analysis

**Goal**: Understand team-wide code quality patterns.

**Steps:**

1. **Ensure team has evaluated commits**:
   ```
   "Evaluate the last 10 commits from each team member and save them"
   ```

2. **Get team-wide statistics**:
   ```
   "Show me team-wide code quality statistics"
   ```

   Claude will call: `get_team_stats`

3. **Identify high performers**:
   ```
   "Who are our top performers by code quality?"
   ```

4. **Identify areas needing support**:
   ```
   "Which team members need coaching or support?"
   ```

5. **Compare team members**:
   ```
   "Compare John's statistics with Sarah's"
   ```

   Claude will call `get_author_stats` for both and provide comparison

6. **Generate team OKRs**:
   ```
   "Based on team stats, what should our team-wide OKRs be?"
   ```

   Claude will synthesize insights and suggest goals

**Use Case**: Sprint retrospectives, team planning, resource allocation

---

### Workflow 5: CI/CD Integration

**Goal**: Automate quality checks in deployment pipeline.

**Pattern for Manual Testing:**

```
"Evaluate the commits in pull request #123 and tell me if they meet
 our quality standards (8.0+ overall)"
```

Claude will:
1. Evaluate the commits (using fast mode for speed)
2. Check if they meet threshold
3. Provide recommendation

**Example conversation:**

```
You: "Evaluate commits abc123, def456, and ghi789 from PR #123 using
     fast mode and tell me if they're all above 8.0 quality"

Claude: [Evaluates 3 commits in fast mode]

Claude: "I've evaluated all 3 commits from PR #123:

**Results:**
1. abc123: 8.3/10 ✅ Meets threshold
2. def456: 7.5/10 ❌ Below threshold
3. ghi789: 8.8/10 ✅ Meets threshold

**Overall:** 2/3 commits meet the 8.0+ requirement.

**Issue with def456:**
- Test coverage: 6.5/10
- Complexity: 7.2/10
- Missing tests for error handling

**Recommendation:**
Request changes on def456. The commit needs additional tests before
merge. The complexity is acceptable, but untested error paths are
a risk.

Would you like me to provide specific test cases that should be added?"

You: "Yes, please suggest test cases"

Claude: [Provides specific test recommendations...]
```

**Use Case**: Pre-merge quality gates, automated reviews, quality enforcement

---

## Advanced Usage Patterns

### Using Inline Configuration

When working in an environment without `.codewave.config.json`:

```
You: "Evaluate HEAD using Google Gemini (I'll provide the API key)"

Claude: [Prompts for parameters or you provide them]

"Use provider: google, api_key: [your-key], model: gemini-2.0-flash-exp"
```

### Analysis Depth Selection

**Fast mode** for quick checks:
```
"Quickly evaluate my last commit using fast mode"
```

**Deep mode** for important reviews:
```
"I need a thorough analysis of commit abc123 using deep mode"
```

### Filtering Evaluations by Date

**Recent work only**:
```
"Show me evaluations from the last week"
```

Claude will calculate date and use `since` parameter.

**Specific date range**:
```
"Show me all evaluations from January 2024"
```

### Partial Hash Matching

You don't need full commit hashes:

```
"Show me the report for commit 1fac"
```

CodeWave will match the partial hash automatically.

### Combining Tools in Conversation

Natural multi-tool workflows:

```
You: "Evaluate my last 5 commits, find the best one, and export it to HTML"

Claude:
1. [Calls batch_evaluate with commits: "last:5"]
2. Identifies highest scoring commit
3. [Calls export_report for that commit]
4. Provides summary with exported file path
```

---

## Tips and Tricks

### Ask for Specific Insights

Instead of: "Evaluate this commit"

Try:
- "Evaluate this commit and focus on security concerns"
- "Evaluate this commit and tell me about test coverage"
- "Evaluate this commit and compare it to my average"

Claude will emphasize relevant aspects.

### Request Trending Analysis

```
"Show me my code quality trend over the last month"
```

```
"Compare my first 10 commits with my last 10 commits"
```

### Find Specific Patterns

```
"Show me all my commits with test coverage below 7.0"
```

```
"Find commits with high technical debt scores"
```

Claude will filter evaluation results accordingly.

### Get Improvement Recommendations

```
"Based on my recent commits, what should I focus on improving?"
```

```
"What's the fastest way to improve my overall quality score?"
```

### Track Progress Over Time

```
"Compare my average quality score this month vs last month"
```

```
"Am I improving in test coverage? Show me the trend"
```

### Prepare for Code Reviews

```
"Evaluate all my commits from the current sprint and tell me which ones
 might need discussion in code review"
```

### Competitive Team Analysis

```
"Who has the highest average quality score on the team?"
```

```
"Show me how I rank compared to my teammates"
```

### Export for Stakeholders

```
"Export my top 5 commits to HTML reports for my manager"
```

### Save Time with Defaults

Claude remembers context, so you can say:
```
"Evaluate my last commit"
[Results shown]

"Now evaluate the one before that"
[Claude understands "that" = HEAD~1]

"Compare those two"
[Claude remembers both commits]
```

---

## Best Practices

### 1. Build History First

Always start by building evaluation history:
```
"Evaluate my last 20 commits and save them"
```

This unlocks all analytics tools.

### 2. Use Appropriate Depth

- **Fast**: CI/CD, quick checks, large batches
- **Normal**: Regular evaluation, most use cases
- **Deep**: Important features, pre-merge reviews

### 3. Save Strategically

Save evaluations you might need later:
- Important commits
- Baseline evaluations
- Batch evaluations
- Pre-merge reviews

### 4. Regular Check-ins

Make it a habit:
```
"Evaluate my commits from today and show me the summary"
```

### 5. Use Natural Language

Don't worry about exact tool names or parameters. Ask naturally:
```
✅ "Show me my code quality stats"
❌ "Call get_author_stats with author: me"
```

Claude handles the tool mapping.

---

## See Also

- [MCP Setup Guide](./MCP_SETUP.md) - Installation and configuration
- [MCP Tools Reference](./MCP_TOOLS_REFERENCE.md) - Complete tool documentation
- [Configuration Guide](./CONFIGURATION.md) - Detailed configuration options
- [Quick Reference](./QUICK_REFERENCE.md) - Fast command lookup

---

**Last Updated**: 2026-01-28
**CodeWave Version**: 0.1.11+
