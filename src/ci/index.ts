import { getStorage, storageExists } from '../storage/StorageManager.js'
import { fullIndex, incrementalIndex } from '../storage/IndexAdapter.js'
import { analyzeImpact, formatImpactResult } from '../impact/ImpactSimulator.js'
import { getTestCoverageStats, discoverUntestedCode } from '../testgen/TestDiscovery.js'
import { detectDrift, formatDriftReports } from '../guardian/DriftDetector.js'
import { getChangedFilesFromGit, reviewChanges, formatReviewResult } from '../guardian/PRReviewer.js'

/**
 * Tier 3: CI/CD integration for Cortex.
 *
 * Run these in your pipeline to:
 * - Index on every push (incremental)
 * - Impact analysis on every PR
 * - Block merges that exceed risk thresholds
 * - Report test coverage gaps
 * - Detect pattern drift
 *
 * Usage in CI:
 *   bun cortex-ci.ts index /path/to/repo
 *   bun cortex-ci.ts impact --entity="processPayment" --max-risk=50
 *   bun cortex-ci.ts coverage --min=40
 *   bun cortex-ci.ts review --base=main
 *   bun cortex-ci.ts drift
 */

export type CIResult = {
	passed: boolean
	output: string
	exitCode: number
}

/** Wrap a CI command in error handling. */
function safe(fn: () => CIResult): CIResult {
	try {
		return fn()
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		return { passed: false, output: `ERROR: ${message}`, exitCode: 1 }
	}
}

/**
 * CI: Index the codebase (incremental if graph exists, full otherwise).
 */
export function ciIndex(projectRoot: string): CIResult {
	return safe(() => {
		const storage = getStorage(projectRoot)

		if (storage.getNodeCount() === 0) {
			const progress = fullIndex(storage, projectRoot)
			return {
				passed: true,
				output: `Full index: ${progress.nodesCreated} nodes, ${progress.edgesCreated} edges`,
				exitCode: 0,
			}
		}

		const result = incrementalIndex(storage, projectRoot)
		return {
			passed: true,
			output: `Incremental: ${result.updated} updated, ${result.deleted} deleted`,
			exitCode: 0,
		}
	})
}

/**
 * CI: Impact analysis — fail if risk exceeds threshold.
 */
export function ciImpact(
	projectRoot: string,
	options: {
		entityName?: string
		filePath?: string
		description?: string
		maxRisk?: number
	},
): CIResult {
	return safe(() => {
		const storage = getStorage(projectRoot)
		const graph = storage.loadFullGraph()

		const result = analyzeImpact(graph, {
			description: options.description ?? `Change to ${options.entityName ?? options.filePath ?? 'unknown'}`,
			filePath: options.filePath,
			entityName: options.entityName,
		})

		const maxRisk = options.maxRisk ?? 70
		const passed = result.riskScore <= maxRisk
		const formatted = formatImpactResult(result)

		return {
			passed,
			output: passed
				? `PASS: Risk ${result.riskScore}/100 (threshold: ${maxRisk})\n\n${formatted}`
				: `FAIL: Risk ${result.riskScore}/100 exceeds threshold ${maxRisk}\n\n${formatted}`,
			exitCode: passed ? 0 : 1,
		}
	})
}

/**
 * CI: Coverage check — fail if below threshold.
 */
export function ciCoverage(
	projectRoot: string,
	minCoveragePercent: number,
): CIResult {
	return safe(() => {
		const storage = getStorage(projectRoot)
		const graph = storage.loadFullGraph()
		const stats = getTestCoverageStats(graph)

		const passed = stats.coveragePercent >= minCoveragePercent

		const byKindLines = Object.entries(stats.byKind)
			.map(([kind, s]) => `  ${kind}: ${s.tested}/${s.total}`)
			.join('\n')

		return {
			passed,
			output: passed
				? `PASS: Coverage ${stats.coveragePercent}% (threshold: ${minCoveragePercent}%)\n\n${byKindLines}`
				: `FAIL: Coverage ${stats.coveragePercent}% below threshold ${minCoveragePercent}%\n\nUntested: ${stats.untested} entities\n${byKindLines}`,
			exitCode: passed ? 0 : 1,
		}
	})
}

/**
 * CI: Review changed files — fail if errors found.
 */
export function ciReview(
	projectRoot: string,
	base?: string,
): CIResult {
	return safe(() => {
		const changedFiles = getChangedFilesFromGit(projectRoot, base)
		if (changedFiles.length === 0) {
			return { passed: true, output: 'No changed files to review.', exitCode: 0 }
		}

		const storage = getStorage(projectRoot)
		const graph = storage.loadFullGraph()
		const result = reviewChanges(graph, changedFiles)

		const errors = result.findings.filter((f) => f.severity === 'error')
		const passed = errors.length === 0

		return {
			passed,
			output: formatReviewResult(result),
			exitCode: passed ? 0 : 1,
		}
	})
}

/**
 * CI: Drift detection — report only (never fails).
 */
export function ciDrift(projectRoot: string): CIResult {
	return safe(() => {
		const storage = getStorage(projectRoot)
		const graph = storage.loadFullGraph()
		const reports = detectDrift(graph)

		return {
			passed: true, // Drift is advisory, not blocking
			output: formatDriftReports(reports),
			exitCode: 0,
		}
	})
}

/**
 * CI runner entry point. Parses args and runs the appropriate command.
 */
export function runCI(args: string[]): CIResult {
	const command = args[0]
	const projectRoot = args[1] ?? process.cwd()

	switch (command) {
		case 'index':
			return ciIndex(projectRoot)

		case 'impact': {
			const entity = args.find((a) => a.startsWith('--entity='))?.split('=')[1]
			const file = args.find((a) => a.startsWith('--file='))?.split('=')[1]
			const maxRisk = parseInt(args.find((a) => a.startsWith('--max-risk='))?.split('=')[1] ?? '70', 10)
			return ciImpact(projectRoot, { entityName: entity, filePath: file, maxRisk })
		}

		case 'coverage': {
			const min = parseInt(args.find((a) => a.startsWith('--min='))?.split('=')[1] ?? '40', 10)
			return ciCoverage(projectRoot, min)
		}

		case 'review': {
			const base = args.find((a) => a.startsWith('--base='))?.split('=')[1]
			return ciReview(projectRoot, base)
		}

		case 'drift':
			return ciDrift(projectRoot)

		default:
			return {
				passed: false,
				output: `Unknown command: ${command}\n\nUsage: cortex-ci <index|impact|coverage|review|drift> [project_root] [options]`,
				exitCode: 1,
			}
	}
}
