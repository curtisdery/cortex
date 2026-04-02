# Cortex

Cortex is a codebase intelligence engine that builds a persistent knowledge graph of any project and exposes it through a CLI, MCP server, and CI toolchain. Point it at a codebase — it indexes every function, class, route, database table, and environment variable, maps the relationships between them, and gives you instant answers about dependencies, impact, test coverage, and code health.

No API keys required. Runs locally. Stores everything in SQLite. Works with any MCP-compatible AI tool.

## What It Does

**Index** — Parses your entire codebase into a knowledge graph stored in SQLite. Supports TypeScript, JavaScript, Python, SQL, JSON, YAML, ENV files, and a generic fallback for Go, Rust, Java, and Ruby. Handles monorepos, filters generated code, and updates incrementally in milliseconds.

**Query** — Ask natural language questions about your code. "What depends on UserService?" traces every caller. "What happens when a user clicks checkout?" follows the data flow across files. "List all routes" returns every HTTP endpoint.

**Impact Analysis** — Before you change something, know what breaks. Cortex computes the blast radius — every affected file, test, and document — assigns a risk score from 0 to 100, and suggests specific actions to mitigate risk.

**Test Discovery** — Finds untested code and ranks it by how dangerous a bug there would be. Prioritizes by number of callers, whether it's on a critical path (reachable from a route or API endpoint), whether it touches the database, and how recently it changed.

**Test Generation** — Generates framework-appropriate test files (Jest, Vitest, Pytest, node:test) using call-site contract inference. Knows how each function is actually used because it reads the callers from the graph, not just the signature.

**Drift Detection** — Scans for pattern inconsistencies that accumulate over time. Mixed naming conventions, conflicting export styles, directories that mix unrelated concerns. Catches the kind of technical debt nobody notices until the codebase is a mess.

**Change Review** — Reviews your recent git changes against the knowledge graph. Flags untested new functions, high-impact modifications (functions with many callers), and database access patterns that need migration verification.

## Install

```bash
git clone https://github.com/curtisdery/cortex.git
cd cortex
bun install
```

Requires [Bun](https://bun.sh) 1.1+.

## Usage

### CLI — One Command, Full Analysis

```bash
bun bin/cortex.ts /path/to/your/project
```

```
Cortex Health Report — my-project
══════════════════════════════════════════════════

📦 Index
  3,421 nodes, 12,085 edges (1.8s)

🧪 Test Coverage
  42% — 1,437 / 3,421 entities tested
  Top untested (by risk):
    1. [85pts] processPayment (src/payments.ts:42)
    2. [72pts] validateOrder (src/orders.ts:18)

📝 Recent Changes
  8 files changed
  [WARN] handleAuth has 22 callers — wide impact

🔍 Pattern Drift
  No issues detected.

──────────────────────────────────────────────────
Result: WARN — 0 errors, 1 warnings
```

### Options

```bash
bun bin/cortex.ts .                      # Analyze current directory
bun bin/cortex.ts . --skip-index         # Use cached graph (instant)
bun bin/cortex.ts . --json               # Machine-readable output
bun bin/cortex.ts . --quiet              # Just PASS/WARN/FAIL
bun bin/cortex.ts . --min-coverage=30    # Fail if coverage below 30%
bun bin/cortex.ts . --base=main          # Review changes since main branch
```

### MCP Server — Connect to Claude Code, Cursor, VS Code

```bash
# Register globally (works from any directory)
claude mcp add --scope user cortex -- bun /absolute/path/to/cortex/bin/cortex-mcp.ts
```

Start a new Claude Code session. 8 tools are available:

| Tool | What it does |
|------|-------------|
| `cortex_index` | Build or update the knowledge graph |
| `cortex_query` | Natural language questions about code relationships |
| `cortex_impact` | Blast radius + risk score for proposed changes |
| `cortex_test_discover` | Find untested code ranked by risk |
| `cortex_test_generate` | Generate test files with call-site context |
| `cortex_guardian_scan` | Detect pattern drift and inconsistencies |
| `cortex_guardian_review` | Review git changes against project patterns |
| `cortex_status` | Graph stats and entity breakdown |

### CI Pipeline

```yaml
- name: Cortex Health Check
  run: bun bin/cortex.ts . --min-coverage=30 --base=main --quiet
```

Exit code 0 = pass, 1 = fail.

## Architecture

```
src/
├── graph/          Knowledge graph (SQLite storage, queries, BFS/DFS traversal)
├── indexer/        File discovery, 5 language parsers, classifiers
├── storage/        SQLite backend, pluggable interface, federation support
├── impact/         Blast radius computation, risk scoring (0-100)
├── testgen/        Test discovery, prioritization, generation, 4 framework templates
├── guardian/       Drift detection, file watcher, PR review
├── orchestrator/   Multi-model routing (Haiku/Sonnet/Opus tiers)
├── ci/             CI pipeline commands
└── types.ts        All TypeScript interfaces
```

**Storage:** SQLite with WAL mode, FTS5 full-text search, indexed columns. Handles 200K+ node graphs. Stored at `~/.claude/cortex/` per project.

**Parsers:** Regex-based extraction (no compiler dependencies). TypeScript/JavaScript (functions, classes, imports, routes, env vars, call detection), Python (classes, decorators, Flask/Django routes, pytest fixtures), SQL (CREATE TABLE, columns, foreign keys, migrations), Config (package.json deps, tsconfig paths, .env definitions), Generic (Go, Rust, Java, Ruby patterns).

**Security:** Parameterized SQL queries, path traversal validation, command injection prevention (execFileSync with array args), symlink escape detection.

## Numbers

| Metric | Value |
|--------|-------|
| Source files | 54 |
| Lines of code | 9,750 |
| Dependencies | 1 (MCP SDK) |
| Test count | 58 passing |
| Index speed | ~12K nodes in 2 seconds |
| Query speed | Sub-millisecond (indexed SQLite) |
| DB size | ~42MB for 2K-file codebase |

## License

MIT
