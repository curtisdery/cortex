import type { GraphNode, KnowledgeGraph } from '../types.js'
import { findNodesByFile, getNeighbors } from '../graph/traversal.js'
import { discoverUntestedInFile } from '../testgen/TestDiscovery.js'

/**
 * Reviews code changes against project patterns using the graph.
 *
 * When invoked via `/cortex guardian review`:
 * 1. Gets diff from git
 * 2. Maps changed lines to graph nodes
 * 3. Checks pattern consistency
 * 4. Reports untested new functions
 */

export type ReviewFinding = {
	file: string
	line?: number
	severity: 'info' | 'warning' | 'error'
	message: string
}

export type ReviewResult = {
	findings: ReviewFinding[]
	changedFiles: string[]
	newFunctions: GraphNode[]
	untestedNewFunctions: GraphNode[]
}

/**
 * Review changed files against the knowledge graph.
 */
export function reviewChanges(
	graph: KnowledgeGraph,
	changedFiles: string[],
): ReviewResult {
	const findings: ReviewFinding[] = []
	const allNewFunctions: GraphNode[] = []
	const allUntestedNew: GraphNode[] = []

	for (const filePath of changedFiles) {
		const fileFindings = reviewFile(graph, filePath)
		findings.push(...fileFindings.findings)
		allNewFunctions.push(...fileFindings.newFunctions)
		allUntestedNew.push(...fileFindings.untestedNewFunctions)
	}

	return {
		findings,
		changedFiles,
		newFunctions: allNewFunctions,
		untestedNewFunctions: allUntestedNew,
	}
}

/**
 * Review a single changed file.
 */
function reviewFile(
	graph: KnowledgeGraph,
	filePath: string,
): {
	findings: ReviewFinding[]
	newFunctions: GraphNode[]
	untestedNewFunctions: GraphNode[]
} {
	const findings: ReviewFinding[] = []

	// Find all entities in this file
	const fileNodes = findNodesByFile(graph, filePath)
	const functions = fileNodes.filter(
		(n) =>
			n.kind === 'function' ||
			n.kind === 'method' ||
			n.kind === 'hook' ||
			n.kind === 'component',
	)

	// Check for untested new functions
	const untested = discoverUntestedInFile(graph, filePath)
	const untestedNodes = untested
		.filter((e) => !e.hasExistingTests)
		.map((e) => e.node)

	if (untestedNodes.length > 0) {
		findings.push({
			file: filePath,
			severity: 'warning',
			message: `${untestedNodes.length} exported function${untestedNodes.length === 1 ? '' : 's'} without tests: ${untestedNodes.map((n) => n.name).slice(0, 5).join(', ')}`,
		})
	}

	// Check for functions with high fan-in that were modified
	for (const fn of functions) {
		const callers = getNeighbors(graph, fn.id, 'incoming', ['calls', 'imports'])
		if (callers.length >= 10) {
			findings.push({
				file: filePath,
				line: fn.startLine,
				severity: 'info',
				message: `"${fn.name}" has ${callers.length} callers — changes here have wide impact`,
			})
		}
	}

	// Check for functions that touch the database
	for (const fn of functions) {
		const dbOps = getNeighbors(graph, fn.id, 'outgoing', ['mutates', 'queries'])
		if (dbOps.length > 0) {
			findings.push({
				file: filePath,
				line: fn.startLine,
				severity: 'info',
				message: `"${fn.name}" accesses ${dbOps.length} database table${dbOps.length === 1 ? '' : 's'} — verify migration compatibility`,
			})
		}
	}

	return {
		findings,
		newFunctions: functions,
		untestedNewFunctions: untestedNodes,
	}
}

/**
 * Validate a git ref to prevent command injection.
 * Only allows alphanumeric, `/`, `-`, `_`, `.`, `~`, `^`, and `@{}`
 */
function isValidGitRef(ref: string): boolean {
	return /^[a-zA-Z0-9._\-/~^@{}]+$/.test(ref) && ref.length < 256
}

/**
 * Get the list of changed files from git diff.
 */
export function getChangedFilesFromGit(
	projectRoot: string,
	base?: string,
): string[] {
	try {
		const { execFileSync } = require('child_process') as typeof import('child_process')
		const diffBase = base ?? 'HEAD~1'

		// Validate git ref to prevent command injection
		if (!isValidGitRef(diffBase)) {
			return []
		}

		const output = execFileSync('git', ['diff', '--name-only', diffBase], {
			cwd: projectRoot,
			encoding: 'utf-8',
			timeout: 10_000,
		})
		return output
			.split('\n')
			.map((l) => l.trim())
			.filter(Boolean)
	} catch {
		return []
	}
}

/**
 * Format review results for display.
 */
export function formatReviewResult(result: ReviewResult): string {
	const lines: string[] = []

	lines.push(`Review: ${result.changedFiles.length} changed file${result.changedFiles.length === 1 ? '' : 's'}`)
	lines.push('═'.repeat(50))

	if (result.findings.length === 0) {
		lines.push('No issues found.')
		return lines.join('\n')
	}

	const errors = result.findings.filter((f) => f.severity === 'error')
	const warnings = result.findings.filter((f) => f.severity === 'warning')
	const infos = result.findings.filter((f) => f.severity === 'info')

	if (errors.length > 0) {
		lines.push('')
		lines.push(`Errors (${errors.length}):`)
		for (const f of errors) {
			lines.push(`  [ERR] ${f.file}${f.line ? `:${f.line}` : ''}: ${f.message}`)
		}
	}

	if (warnings.length > 0) {
		lines.push('')
		lines.push(`Warnings (${warnings.length}):`)
		for (const f of warnings) {
			lines.push(`  [WARN] ${f.file}${f.line ? `:${f.line}` : ''}: ${f.message}`)
		}
	}

	if (infos.length > 0) {
		lines.push('')
		lines.push(`Info (${infos.length}):`)
		for (const f of infos) {
			lines.push(`  [INFO] ${f.file}${f.line ? `:${f.line}` : ''}: ${f.message}`)
		}
	}

	if (result.untestedNewFunctions.length > 0) {
		lines.push('')
		lines.push(
			`Untested functions: ${result.untestedNewFunctions.map((n) => n.name).join(', ')}`,
		)
	}

	return lines.join('\n')
}
