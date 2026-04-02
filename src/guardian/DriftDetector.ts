import type { DriftReport, GraphNode, KnowledgeGraph } from '../types.js'
import { findNodesByKind } from '../graph/traversal.js'

/**
 * Detects pattern inconsistencies (drift) within the codebase.
 *
 * Scans the graph for modules where multiple conflicting
 * patterns coexist — e.g., mixed error handling, naming
 * conventions, or import styles.
 */

type PatternCategory =
	| 'error_handling'
	| 'naming_convention'
	| 'async_pattern'
	| 'export_style'

/**
 * Run a full drift detection scan.
 */
export function detectDrift(graph: KnowledgeGraph): DriftReport[] {
	const reports: DriftReport[] = []

	reports.push(...detectNamingDrift(graph))
	reports.push(...detectExportStyleDrift(graph))
	reports.push(...detectMixedEntityKinds(graph))

	return reports
}

/**
 * Detect naming convention inconsistencies within the same directory.
 */
function detectNamingDrift(graph: KnowledgeGraph): DriftReport[] {
	const reports: DriftReport[] = []

	// Group functions by directory
	const byDir = new Map<string, GraphNode[]>()
	for (const node of graph.nodes.values()) {
		if (node.kind !== 'function' && node.kind !== 'hook') continue
		const dir = node.filePath.split('/').slice(0, -1).join('/')
		if (!byDir.has(dir)) byDir.set(dir, [])
		byDir.get(dir)!.push(node)
	}

	for (const [dir, nodes] of byDir) {
		if (nodes.length < 3) continue

		const camelCase = nodes.filter((n) => /^[a-z][a-zA-Z0-9]*$/.test(n.name))
		const snakeCase = nodes.filter((n) => /^[a-z][a-z0-9_]*$/.test(n.name) && n.name.includes('_'))
		const pascalCase = nodes.filter((n) => /^[A-Z][a-zA-Z0-9]*$/.test(n.name))

		const styles = []
		if (camelCase.length > 0) styles.push(`camelCase (${camelCase.length})`)
		if (snakeCase.length > 0) styles.push(`snake_case (${snakeCase.length})`)
		if (pascalCase.length > 0) styles.push(`PascalCase (${pascalCase.length})`)

		// Only report if there's a genuine mix (not just camel + pascal which is normal for TS)
		if (snakeCase.length > 0 && (camelCase.length > 0 || pascalCase.length > 0)) {
			reports.push({
				category: 'naming_convention',
				description: `Mixed naming conventions in ${dir}/: ${styles.join(', ')}`,
				files: [...new Set(nodes.map((n) => n.filePath))].slice(0, 5),
				patterns: styles,
				severity: 'warning',
				suggestedFix: 'Standardize on a single naming convention per directory',
			})
		}
	}

	return reports
}

/**
 * Detect inconsistent export styles within the same module.
 */
function detectExportStyleDrift(graph: KnowledgeGraph): DriftReport[] {
	const reports: DriftReport[] = []

	// Group exported entities by file
	const byFile = new Map<string, GraphNode[]>()
	for (const node of graph.nodes.values()) {
		if (!node.exportedAs || node.exportedAs === 'none' || node.kind === 'file') continue
		if (!byFile.has(node.filePath)) byFile.set(node.filePath, [])
		byFile.get(node.filePath)!.push(node)
	}

	for (const [filePath, nodes] of byFile) {
		if (nodes.length < 3) continue

		const hasDefault = nodes.some((n) => n.exportedAs === 'default')
		const namedCount = nodes.filter((n) => n.exportedAs === 'named').length

		// File has both default export AND many named exports — potential confusion
		if (hasDefault && namedCount >= 5) {
			reports.push({
				category: 'export_style',
				description: `${filePath} mixes default export with ${namedCount} named exports — consumers may import inconsistently`,
				files: [filePath],
				patterns: ['default export', `${namedCount} named exports`],
				severity: 'info',
				suggestedFix: 'Consider using only named exports for consistency',
			})
		}
	}

	return reports
}

/**
 * Detect directories that mix unrelated entity kinds.
 * E.g., a "components" dir containing utility functions, or
 * a "utils" dir containing React components.
 */
function detectMixedEntityKinds(graph: KnowledgeGraph): DriftReport[] {
	const reports: DriftReport[] = []

	const byDir = new Map<string, Map<string, number>>()
	for (const node of graph.nodes.values()) {
		if (node.kind === 'file' || node.kind === 'env_var') continue
		const dir = node.filePath.split('/').slice(0, -1).join('/')
		if (!byDir.has(dir)) byDir.set(dir, new Map())
		const kinds = byDir.get(dir)!
		kinds.set(node.kind, (kinds.get(node.kind) ?? 0) + 1)
	}

	// Directories where mixing components and functions is expected
	const mixingAllowedPatterns = [
		'/tools/',     // Tool dirs naturally have UI rendering + logic
		'/buddy',      // Feature dirs with types + components
		'/hooks',      // Hook dirs have hooks + their helpers
		'/commands/',  // Command dirs have UI + logic
	]

	for (const [dir, kinds] of byDir) {
		// Skip directories where mixing is expected
		if (mixingAllowedPatterns.some((p) => dir.includes(p))) continue

		// Check for components in non-component dirs
		if (
			!dir.includes('component') &&
			(kinds.get('component') ?? 0) >= 3 &&
			(kinds.get('function') ?? 0) >= 3
		) {
			reports.push({
				category: 'organization',
				description: `${dir}/ mixes ${kinds.get('component')} components with ${kinds.get('function')} functions — consider separating`,
				files: [],
				patterns: [`${kinds.get('component')} components`, `${kinds.get('function')} functions`],
				severity: 'info',
			})
		}
	}

	return reports
}

/**
 * Format drift reports for display.
 */
export function formatDriftReports(reports: DriftReport[]): string {
	if (reports.length === 0) return 'No pattern drift detected.'

	const lines = [`Found ${reports.length} drift issue${reports.length === 1 ? '' : 's'}:`, '']

	for (const report of reports) {
		const icon =
			report.severity === 'error'
				? 'ERR'
				: report.severity === 'warning'
					? 'WARN'
					: 'INFO'
		lines.push(`[${icon}] ${report.description}`)
		if (report.files.length > 0) {
			lines.push(`  Files: ${report.files.join(', ')}`)
		}
		if (report.suggestedFix) {
			lines.push(`  Fix: ${report.suggestedFix}`)
		}
		lines.push('')
	}

	return lines.join('\n')
}
