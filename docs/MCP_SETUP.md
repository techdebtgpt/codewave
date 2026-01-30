# CodeWave MCP Setup Guide

Complete guide to setting up CodeWave as an MCP (Model Context Protocol) server for Claude Desktop.

## Table of Contents

- [What is MCP?](#what-is-mcp)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
  - [Step 1: Install CodeWave](#step-1-install-codewave)
  - [Step 2: Configure CodeWave](#step-2-configure-codewave)
  - [Step 3: Setup Claude Desktop](#step-3-setup-claude-desktop)
  - [Step 4: Restart and Verify](#step-4-restart-and-verify)
- [Quick Verification](#quick-verification)
- [Troubleshooting](#troubleshooting)
- [Next Steps](#next-steps)

---

## What is MCP?

**MCP (Model Context Protocol)** is an open standard developed by Anthropic that allows AI applications like Claude Desktop to connect to external tools and data sources.

### Why Use CodeWave with Claude Desktop?

Instead of running command-line evaluations, you can now:

- **Chat naturally** with Claude to evaluate commits
- **Ask questions** about code quality without memorizing commands
- **Get insights** through conversation instead of reading raw JSON
- **Analyze patterns** across commits with natural language queries
- **Generate reports** on demand without leaving your chat window

### How It Works

```
You: "Evaluate my last commit and tell me if it's good"
     ↓
Claude Desktop → CodeWave MCP Server → Multi-Agent Evaluation → Results
     ↓
Claude: "I've analyzed commit abc123. Overall score: 8.5/10..."
```

**Benefits over CLI:**
- No command syntax to remember
- Conversational interface
- Claude interprets results for you
- Can ask follow-up questions
- Combines tools in intelligent ways

---

## Prerequisites

Before setting up CodeWave MCP, ensure you have:

### 1. Node.js ≥18.0.0

Check your version:
```bash
node --version
```

If you need to install or update Node.js:
- **macOS**: `brew install node` or download from [nodejs.org](https://nodejs.org)
- **Windows**: Download installer from [nodejs.org](https://nodejs.org)
- **Linux**: Use your package manager (apt, yum, pacman)

### 2. Claude Desktop App

Download and install from:
- **Official site**: [claude.ai/download](https://claude.ai/download)
- **macOS**: Available on the Mac App Store
- **Windows**: Direct download from Anthropic
- **Linux**: AppImage available

### 3. Git Repository

CodeWave evaluates git commits, so you need:
- A git repository to analyze
- Commits to evaluate
- Access to commit history

### 4. LLM API Key

CodeWave uses AI models for evaluation. You need an API key from one of:
- **Anthropic** (Claude): [console.anthropic.com](https://console.anthropic.com)
- **OpenAI** (GPT): [platform.openai.com](https://platform.openai.com)
- **Google** (Gemini): [ai.google.dev](https://ai.google.dev)
- **Groq** (Fast inference): [console.groq.com](https://console.groq.com)
- **Ollama** (Local, free): [ollama.ai](https://ollama.ai) - No API key needed
- **xAI** (Grok): [x.ai](https://x.ai)
- **LM Studio** (Local, free): [lmstudio.ai](https://lmstudio.ai) - No API key needed

---

## Installation

### Step 1: Install CodeWave

#### Option A: Global Installation (Recommended)

```bash
npm install -g @techdebtgpt/codewave
```

Verify installation:
```bash
codewave --version
```

#### Option B: Local Development

If you're developing or testing:

```bash
git clone https://github.com/techdebtgpt/codewave.git
cd codewave
npm install
npm run build
```

The MCP server binary will be at: `./dist/cli/mcp-server.js`

---

### Step 2: Configure CodeWave

CodeWave needs configuration before it can evaluate commits. Run the interactive setup:

```bash
codewave config --init
```

This wizard will guide you through:

1. **Choose LLM Provider**: anthropic, openai, google, groq, ollama, xai, lm-studio
2. **Enter API Key**: Your provider's API key (not needed for ollama/lm-studio)
3. **Select Model**: Recommended models for your provider
4. **Enable Agents**: Which analysis agents to use (default: all)
5. **Set Defaults**: Batch size, output directory, report preferences

Configuration is saved to `.codewave.config.json` in your home directory or repository root.

**Verify configuration:**
```bash
codewave config show
```

---

### Step 3: Setup Claude Desktop

Now configure Claude Desktop to use CodeWave as an MCP server.

#### Find Claude Desktop Config File

The configuration file location depends on your operating system:

**macOS:**
```
~/Library/Application Support/Claude/claude_desktop_config.json
```

**Windows:**
```
%APPDATA%/Claude/claude_desktop_config.json
```

Or typically:
```
C:\Users\YourUsername\AppData\Roaming\Claude\claude_desktop_config.json
```

**Linux:**
```
~/.config/Claude/claude_desktop_config.json
```

#### Create or Edit Configuration

Open the `claude_desktop_config.json` file in a text editor. If it doesn't exist, create it.

**For global npm installation:**

First, find where CodeWave is installed:
```bash
npm root -g
```

This shows your global node_modules path (e.g., `/usr/local/lib/node_modules`)

Then add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "codewave": {
      "command": "node",
      "args": [
        "/usr/local/lib/node_modules/@techdebtgpt/codewave/dist/cli/mcp-server.js"
      ]
    }
  }
}
```

Replace `/usr/local/lib/node_modules` with your actual path from `npm root -g`.

**For local development:**

```json
{
  "mcpServers": {
    "codewave": {
      "command": "node",
      "args": [
        "/absolute/path/to/codewave/dist/cli/mcp-server.js"
      ]
    }
  }
}
```

Replace `/absolute/path/to/codewave` with the actual path to your cloned repository.

**Important Notes:**
- Use **absolute paths** only (no `~` or relative paths)
- On Windows, use forward slashes `/` or escaped backslashes `\\`
- The JSON must be valid (trailing commas not allowed)

**Example for Windows:**
```json
{
  "mcpServers": {
    "codewave": {
      "command": "node",
      "args": [
        "C:/Users/John/AppData/Roaming/npm/node_modules/@techdebtgpt/codewave/dist/cli/mcp-server.js"
      ]
    }
  }
}
```

#### If You Have Other MCP Servers

If you already have other MCP servers configured, just add CodeWave:

```json
{
  "mcpServers": {
    "existing-server": {
      "command": "...",
      "args": ["..."]
    },
    "codewave": {
      "command": "node",
      "args": [
        "/path/to/codewave/dist/cli/mcp-server.js"
      ]
    }
  }
}
```

---

### Step 4: Restart and Verify

1. **Save** the `claude_desktop_config.json` file
2. **Completely quit** Claude Desktop (not just close the window):
   - **macOS**: Cmd+Q or right-click dock icon → Quit
   - **Windows**: Right-click system tray icon → Exit
   - **Linux**: Close all windows and quit from system tray
3. **Restart** Claude Desktop
4. **Check for CodeWave tools**:
   - Look for the MCP icon or tools panel in Claude Desktop
   - CodeWave tools should be visible in the available tools list

---

## Quick Verification

Test that CodeWave MCP is working correctly.

### Test 1: Check Configuration

Start a new conversation in Claude Desktop and ask:

```
Check my CodeWave configuration
```

**Expected response:**
Claude will use the `check_config` tool and show:
- Provider: anthropic/openai/google/etc.
- Model: claude-3-5-sonnet/gpt-4/gemini-2.0-flash/etc.
- API Key: Present (✓) or Missing (✗)
- Enabled Agents: BA, DA, DR, SA, QA

### Test 2: List Evaluations

If you have previous evaluations:

```
Show me my past CodeWave evaluations
```

**Expected response:**
Claude will use the `list_evaluations` tool and show a list of evaluated commits with metrics.

### Test 3: Evaluate a Commit

Navigate to a git repository and ask:

```
Evaluate my last commit
```

**Expected response:**
Claude will use the `evaluate_commit` tool, which typically takes 30-60 seconds, and then show:
- Commit hash and message
- Overall quality score (0-10)
- Metrics breakdown (code quality, complexity, technical debt, etc.)
- Agent summaries
- Concerns and recommendations

---

## Troubleshooting

### Tools Not Appearing in Claude Desktop

**Symptoms:**
- CodeWave tools don't show in the tools list
- Claude says "I don't have access to CodeWave tools"

**Solutions:**

1. **Verify config file location**:
   ```bash
   # macOS/Linux
   ls -la ~/Library/Application\ Support/Claude/claude_desktop_config.json

   # Windows
   dir %APPDATA%\Claude\claude_desktop_config.json
   ```

2. **Check JSON syntax**:
   - Use a JSON validator: [jsonlint.com](https://jsonlint.com)
   - No trailing commas
   - All quotes must be double quotes `"`
   - Paths must use forward slashes `/` or escaped backslashes `\\`

3. **Verify absolute path**:
   ```bash
   # Test the path directly
   node /absolute/path/to/codewave/dist/cli/mcp-server.js
   ```

   If this fails, the path is incorrect.

4. **Check permissions**:
   ```bash
   # macOS/Linux - make sure file is readable
   chmod +r /path/to/codewave/dist/cli/mcp-server.js
   ```

5. **Restart Claude Desktop completely**:
   - Don't just close windows - fully quit the application
   - Wait 5 seconds
   - Reopen Claude Desktop

### "Server Not Responding" Errors

**Symptoms:**
- Tools appear but fail when used
- "MCP server error" messages
- Timeouts

**Solutions:**

1. **Check CodeWave configuration**:
   ```bash
   codewave config show
   ```

   Verify API key is set and valid.

2. **Test MCP server directly**:
   ```bash
   node /path/to/codewave/dist/cli/mcp-server.js
   ```

   It should start without errors and wait for input.

3. **Check Node.js version**:
   ```bash
   node --version
   ```

   Must be ≥18.0.0

4. **Rebuild if using local development**:
   ```bash
   cd /path/to/codewave
   npm run build
   ```

### Path Issues (Relative vs Absolute)

**Symptoms:**
- "Cannot find module" errors
- Path not found

**Solutions:**

1. **Always use absolute paths** in `claude_desktop_config.json`
2. **Don't use `~` for home directory** - expand to full path
3. **Find npm global modules**:
   ```bash
   npm root -g
   ```

   Then add `/node_modules/@techdebtgpt/codewave/dist/cli/mcp-server.js`

4. **Windows paths**:
   - Use forward slashes: `C:/Users/...`
   - Or escaped backslashes: `C:\\Users\\...`
   - Don't mix both

### Permission Issues

**Symptoms:**
- "Permission denied" errors
- "EACCES" errors

**Solutions:**

1. **macOS/Linux - Check file permissions**:
   ```bash
   ls -la /path/to/codewave/dist/cli/mcp-server.js
   ```

   Should be readable (r-- at minimum)

2. **Fix permissions**:
   ```bash
   chmod +r /path/to/codewave/dist/cli/mcp-server.js
   ```

3. **Check directory permissions**:
   ```bash
   ls -la /path/to/codewave/dist/cli/
   ```

### Debugging with MCP Inspector

For advanced debugging, use the MCP Inspector tool:

```bash
# Install MCP Inspector
npm install -g @modelcontextprotocol/inspector

# Run CodeWave with inspector
npx @modelcontextprotocol/inspector node /path/to/codewave/dist/cli/mcp-server.js
```

This opens a web UI where you can:
- Test tool calls manually
- See request/response JSON
- Debug parameter validation
- Check error messages

### Checking Logs

Claude Desktop logs MCP server errors. Check:

**macOS:**
```bash
tail -f ~/Library/Logs/Claude/mcp*.log
```

**Windows:**
```
%APPDATA%\Claude\logs\
```

**Linux:**
```bash
tail -f ~/.config/Claude/logs/mcp*.log
```

---

## Next Steps

Now that CodeWave MCP is set up, you can:

1. **Learn about available tools**: See [MCP_TOOLS_REFERENCE.md](./MCP_TOOLS_REFERENCE.md)
   - 10 tools for evaluation, analytics, and reporting
   - Complete parameter reference
   - Example requests and responses

2. **Try practical examples**: See [MCP_EXAMPLES.md](./MCP_EXAMPLES.md)
   - Example conversations with Claude Desktop
   - Step-by-step workflows
   - Tips and tricks

3. **Understand MCP configuration**: See [CONFIGURATION.md](./CONFIGURATION.md)
   - File-based vs inline configuration
   - API key security
   - Configuration priority

4. **Quick reference**: See [QUICK_REFERENCE.md](./QUICK_REFERENCE.md)
   - Most common tool calls
   - Setup checklist
   - MCP vs CLI comparison

---

## Additional Resources

### Official Documentation

- **MCP Specification**: [modelcontextprotocol.io](https://modelcontextprotocol.io)
- **MCP GitHub**: [github.com/modelcontextprotocol](https://github.com/modelcontextprotocol)
- **Claude Desktop**: [claude.ai/download](https://claude.ai/download)

### CodeWave Documentation

- **Main README**: [README.md](../README.md)
- **CLI Reference**: [CLI.md](./CLI.md)
- **Architecture**: [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Troubleshooting**: [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)

### Getting Help

- **Issues**: [github.com/techdebtgpt/codewave/issues](https://github.com/techdebtgpt/codewave/issues)
- **Discussions**: [github.com/techdebtgpt/codewave/discussions](https://github.com/techdebtgpt/codewave/discussions)

---

**Last Updated**: 2026-01-28
**CodeWave Version**: 0.1.11+
