#!/usr/bin/env bun
/**
 * Cortex CLI — Single-command codebase health analysis.
 *
 * Usage:
 *   cortex [project-path] [options]
 *   cortex /path/to/project
 *   cortex . --json
 *   cortex . --min-coverage=30
 *
 * Options:
 *   --skip-index       Use existing graph without re-indexing
 *   --base=REF         Git diff base for change review (default: HEAD~1)
 *   --min-coverage=N   Error if test coverage below N%
 *   --json             Output as JSON
 *   --quiet            Only summary line + exit code
 *   --help             Show this help
 */

import { resolve } from 'path'
import { getStorage, storageExists } from '../src/storage/StorageManager.js'
import { fullIndex, incrementalIndex } from '../src/storage/IndexAdapter.js'
import { getTestCoverageStats, discoverUntestedCode } from '../src/testgen/TestDiscovery.js'
import { prioritizeTests } from '../src/testgen/TestPrioritizer.js'
import { getChangedFilesFromGit, reviewChanges } from '../src/guardian/PRReviewer.js'
import { detectDrift } from '../src/guardian/DriftDetector.js'
import type { KnowledgeGraph } from '../src/types.js'

// ─── Parse Args ─────────────────────────────────────────────────

const args = process.argv.slice(2)
const flags = new Set(args.filter((a) => a.startsWith('--')))
const positional = args.filter((a) => !a.startsWith('--'))

if (flags.has('--help') || flags.has('-h')) {
	console.log(`
Cortex — Codebase Intelligence Engine

Usage: cortex [project-path] [options]

Options:
  --skip-index       Use existing graph without re-indexing
  --base=REF         Git diff base for change review (default: HEAD~1)
  --min-coverage=N   Error if test coverage below N%
  --json             Output as JSON
  --quiet            Only summary line + exit code
  --help             Show this help

MCP Server:
  cortex-mcp         Start the MCP server (stdio transport)

Examples:
  cortex .                          Analyze current directory
  cortex /path/to/project           Analyze specific project
  cortex . --min-coverage=30        Fail if coverage below 30%
  cortex . --json                   Machine-readable output
  cortex . --base=main              Review changes since main branch
`)
	process.exit(0)
}

const projectRoot = resolve(positional[0] ?? '.')
const skipIndex = flags.has('--skip-index')
const jsonOutput = flags.has('--json')
const quiet = flags.has('--quiet')
const baseRef = args.find((a) => a.startsWith('--base='))?.split('=')[1] ?? 'HEAD~1'
const minCoverage = parseInt(
	args.find((a) => a.startsWith('--min-coverage='))?.split('=')[1] ?? '-1',
	10,
)

const projectName = projectRoot.split('/').pop() ?? projectRoot

// ─── Report Data ────────────────────────────────────────────────

type ReportSection = {
	title: string
	icon: string
	lines: string[]
	errors: number
	warnings: number
}

const sections: ReportSection[] = []
let totalErrors = 0
let totalWarnings = 0

function addSection(
	title: string,
	icon: string,
	fn: () => { lines: string[]; errors?: number; warnings?: number },
): void {
	try {
		const result = fn()
		const errors = result.errors ?? 0
		const warnings = result.warnings ?? 0
		totalErrors += errors
		totalWarnings += warnings
		sections.push({ title, icon, lines: result.lines, errors, warnings })
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		totalErrors++
		sections.push({ title, icon, lines: [`ERROR: ${message}`], errors: 1, warnings: 0 })
	}
}

// ─── Run Pipeline ───────────────────────────────────────────────

const indexStart = Date.now()
let graph: KnowledgeGraph

if (skipIndex && storageExists(projectRoot)) {
	const storage = getStorage(projectRoot)
	graph = storage.loadFullGraph()
	addSection('Index', '\u{1F4E6}', () => ({
		lines: [`${storage.getStats().nodeCount} nodes, ${storage.getStats().edgeCount} edges (cached)`],
	}))
} else {
	const storage = getStorage(projectRoot)
	const hasExisting = storage.getNodeCount() > 0

	if (hasExisting) {
		const result = incrementalIndex(storage, projectRoot)
		const ms = Date.now() - indexStart
		const stats = storage.getStats()
		graph = storage.loadFullGraph()
		addSection('Index', '\u{1F4E6}', () => ({
			lines: [
				`${stats.nodeCount} nodes, ${stats.edgeCount} edges (${ms}ms)`,
				result.updated > 0 || result.deleted > 0
					? `Updated ${result.updated} files, deleted ${result.deleted}`
					: 'No changes since last index',
			],
		}))
	} else {
		const progress = fullIndex(storage, projectRoot)
		const ms = Date.now() - indexStart
		graph = storage.loadFullGraph()
		addSection('Index', '\u{1F4E6}', () => {
			const kindCounts = new Map<string, number>()
			for (const node of graph.nodes.values()) {
				kindCounts.set(node.kind, (kindCounts.get(node.kind) ?? 0) + 1)
			}
			const breakdown = [...kindCounts.entries()]
				.sort((a, b) => b[1] - a[1])
				.slice(0, 6)
				.map(([kind, count]) => `${count} ${kind}s`)
				.join(', ')
			return { lines: [`${progress.nodesCreated} nodes, ${progress.edgesCreated} edges (${ms}ms)`, breakdown] }
		})
	}
}

// Test Coverage
addSection('Test Coverage', '\u{1F9EA}', () => {
	const stats = getTestCoverageStats(graph)
	const untested = discoverUntestedCode(graph)
	const candidates = prioritizeTests(graph, untested, { maxCandidates: 5 })

	const lines: string[] = [`${stats.coveragePercent}% \u2014 ${stats.tested} / ${stats.totalTestable} entities tested`]

	if (Object.keys(stats.byKind).length > 0) {
		lines.push(Object.entries(stats.byKind).filter(([, s]) => s.total > 0).map(([kind, s]) => `${kind}: ${s.tested}/${s.total}`).join(', '))
	}

	if (candidates.length > 0) {
		lines.push('', 'Top untested (by risk):')
		for (let i = 0; i < candidates.length; i++) {
			const c = candidates[i]!
			lines.push(`  ${i + 1}. [${c.priority}pts] ${c.node.name} (${c.node.filePath}${c.node.startLine ? `:${c.node.startLine}` : ''})`)
		}
	}

	let errors = 0
	if (minCoverage >= 0 && stats.coveragePercent < minCoverage) {
		lines.push('', `FAIL: Coverage ${stats.coveragePercent}% below threshold ${minCoverage}%`)
		errors = 1
	}
	return { lines, errors }
})

// Recent Changes
addSection('Recent Changes', '\u{1F4DD}', () => {
	const changedFiles = getChangedFilesFromGit(projectRoot, baseRef)
	if (changedFiles.length === 0) return { lines: [`No changed files (diff base: ${baseRef})`] }

	const result = reviewChanges(graph, changedFiles)
	const errors = result.findings.filter((f) => f.severity === 'error').length
	const warnings = result.findings.filter((f) => f.severity === 'warning').length

	const lines: string[] = [`${changedFiles.length} files changed (diff base: ${baseRef})`]
	if (result.findings.length === 0) {
		lines.push('No issues found.')
	} else {
		for (const f of result.findings.slice(0, 10)) {
			const icon = f.severity === 'error' ? 'ERR' : f.severity === 'warning' ? 'WARN' : 'INFO'
			lines.push(`  [${icon}] ${f.message}`)
		}
		if (result.findings.length > 10) lines.push(`  ... and ${result.findings.length - 10} more`)
	}
	return { lines, errors, warnings }
})

// Pattern Drift
addSection('Pattern Drift', '\u{1F50D}', () => {
	const reports = detectDrift(graph)
	if (reports.length === 0) return { lines: ['No issues detected.'] }

	const warnings = reports.filter((r) => r.severity === 'warning').length
	const lines: string[] = [`${reports.length} issue${reports.length === 1 ? '' : 's'} found`]
	for (const report of reports.slice(0, 8)) {
		const icon = report.severity === 'warning' ? 'WARN' : 'INFO'
		lines.push(`  [${icon}] ${report.description}`)
	}
	return { lines, warnings }
})

// ─── Output ─────────────────────────────────────────────────────

if (jsonOutput) {
	console.log(JSON.stringify({
		project: projectName, projectRoot,
		timestamp: new Date().toISOString(),
		summary: { errors: totalErrors, warnings: totalWarnings },
		sections: sections.map((s) => ({ title: s.title, errors: s.errors, warnings: s.warnings, content: s.lines.join('\n') })),
	}, null, 2))
} else if (quiet) {
	const status = totalErrors > 0 ? 'FAIL' : totalWarnings > 0 ? 'WARN' : 'PASS'
	console.log(`${status}: ${totalErrors} errors, ${totalWarnings} warnings`)
} else {
	console.log(`\nCortex Health Report \u2014 ${projectName}`)
	console.log('\u2550'.repeat(50))
	for (const section of sections) {
		console.log(`\n${section.icon} ${section.title}`)
		for (const line of section.lines) console.log(`  ${line}`)
	}
	console.log(`\n${'\u2500'.repeat(50)}`)
	const status = totalErrors > 0 ? 'FAIL' : totalWarnings > 0 ? 'WARN' : 'PASS'
	console.log(`Result: ${status} \u2014 ${totalErrors} errors, ${totalWarnings} warnings`)
}

process.exit(totalErrors > 0 ? 1 : 0)
