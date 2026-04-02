import type { GraphNode, KnowledgeGraph } from '../types.js'
import { getNeighbors } from '../graph/traversal.js'
import type { BlastRadiusResult } from './BlastRadius.js'

/**
 * Assigns a 0-100 risk score to a proposed change based on
 * the blast radius and characteristics of affected code.
 */

export type RiskAssessment = {
	score: number // 0-100
	level: 'low' | 'medium' | 'high' | 'critical'
	factors: RiskFactor[]
}

export type RiskFactor = {
	name: string
	points: number
	description: string
}

/**
 * Compute a risk score for a change based on its blast radius.
 */
export function assessRisk(
	graph: KnowledgeGraph,
	targetNode: GraphNode,
	blastRadius: BlastRadiusResult,
): RiskAssessment {
	const factors: RiskFactor[] = []

	// ─── Breadth: Number of affected files (0-25 points) ────────
	const fileCount = blastRadius.affectedFiles.length
	if (fileCount >= 20) {
		factors.push({
			name: 'high_breadth',
			points: 25,
			description: `Affects ${fileCount} files — very broad impact`,
		})
	} else if (fileCount >= 10) {
		factors.push({
			name: 'medium_breadth',
			points: 15,
			description: `Affects ${fileCount} files`,
		})
	} else if (fileCount >= 5) {
		factors.push({
			name: 'moderate_breadth',
			points: 8,
			description: `Affects ${fileCount} files`,
		})
	} else if (fileCount > 0) {
		factors.push({
			name: 'low_breadth',
			points: 3,
			description: `Affects ${fileCount} file${fileCount === 1 ? '' : 's'}`,
		})
	}

	// ─── Depth: Max graph distance (0-15 points) ────────────────
	const maxDistance = blastRadius.affectedFiles.reduce(
		(max, f) => Math.max(max, f.distance),
		0,
	)
	if (maxDistance >= 5) {
		factors.push({
			name: 'deep_cascade',
			points: 15,
			description: `Effects cascade ${maxDistance} hops deep — hard to predict consequences`,
		})
	} else if (maxDistance >= 3) {
		factors.push({
			name: 'moderate_cascade',
			points: 8,
			description: `Effects reach ${maxDistance} hops deep`,
		})
	}

	// ─── Criticality: Routes, APIs, DB mutations (0-20 points) ──
	const criticalKinds = new Set(['route', 'api_endpoint', 'middleware'])
	const hasCriticalTarget = criticalKinds.has(targetNode.kind)
	const criticalAffected = blastRadius.affectedFiles.flatMap((f) =>
		f.nodes.filter((n) => criticalKinds.has(n.kind)),
	)

	if (hasCriticalTarget) {
		factors.push({
			name: 'critical_target',
			points: 15,
			description: `Changing a ${targetNode.kind} directly — user-facing impact`,
		})
	}
	if (criticalAffected.length > 0) {
		factors.push({
			name: 'critical_affected',
			points: Math.min(criticalAffected.length * 3, 15),
			description: `${criticalAffected.length} critical endpoint${criticalAffected.length === 1 ? '' : 's'} affected`,
		})
	}

	// DB mutations
	const dbMutations = getNeighbors(graph, targetNode.id, 'outgoing', [
		'mutates',
		'queries',
	])
	if (dbMutations.length > 0) {
		factors.push({
			name: 'database_impact',
			points: 10,
			description: `Touches ${dbMutations.length} database table${dbMutations.length === 1 ? '' : 's'}`,
		})
	}

	// ─── Test Coverage: Whether affected code has tests (0-20 points) ─
	const testCount = blastRadius.affectedTests.length
	if (testCount === 0 && fileCount > 0) {
		factors.push({
			name: 'no_test_coverage',
			points: 20,
			description: 'No tests cover the affected code — regressions will be silent',
		})
	} else if (testCount < fileCount / 2) {
		factors.push({
			name: 'low_test_coverage',
			points: 10,
			description: `Only ${testCount} tests for ${fileCount} affected files`,
		})
	}

	// ─── Frequency: How many callers (0-20 points) ──────────────
	const callers = getNeighbors(graph, targetNode.id, 'incoming', [
		'calls',
		'imports',
		'depends_on',
	])
	if (callers.length >= 20) {
		factors.push({
			name: 'heavily_used',
			points: 20,
			description: `${callers.length} direct callers — widely used in the codebase`,
		})
	} else if (callers.length >= 10) {
		factors.push({
			name: 'moderately_used',
			points: 12,
			description: `${callers.length} direct callers`,
		})
	} else if (callers.length >= 5) {
		factors.push({
			name: 'some_callers',
			points: 5,
			description: `${callers.length} direct callers`,
		})
	}

	// Sum up
	const score = Math.min(
		factors.reduce((sum, f) => sum + f.points, 0),
		100,
	)

	const level: RiskAssessment['level'] =
		score >= 70
			? 'critical'
			: score >= 45
				? 'high'
				: score >= 20
					? 'medium'
					: 'low'

	return { score, level, factors }
}

/**
 * Generate suggested actions based on risk assessment.
 */
export function suggestActions(
	risk: RiskAssessment,
	blastRadius: BlastRadiusResult,
): string[] {
	const actions: string[] = []

	// Always suggest running tests if they exist
	if (blastRadius.affectedTests.length > 0) {
		actions.push(
			`Run ${blastRadius.affectedTests.length} affected test${blastRadius.affectedTests.length === 1 ? '' : 's'} before merging`,
		)
	}

	// Suggest adding tests if coverage is low
	const noTests = risk.factors.find(
		(f) => f.name === 'no_test_coverage' || f.name === 'low_test_coverage',
	)
	if (noTests) {
		actions.push('Add tests for the changed code before merging')
	}

	// Suggest careful review for high-risk changes
	if (risk.level === 'critical' || risk.level === 'high') {
		actions.push('Request a thorough code review — high blast radius')
	}

	// Suggest incremental rollout for widely-used code
	if (risk.factors.some((f) => f.name === 'heavily_used')) {
		actions.push('Consider a phased rollout — many callers depend on this')
	}

	// Suggest migration for database changes
	if (risk.factors.some((f) => f.name === 'database_impact')) {
		actions.push('Verify database migration is backward-compatible')
	}

	// Suggest checking endpoints for critical changes
	if (risk.factors.some((f) => f.name === 'critical_target' || f.name === 'critical_affected')) {
		actions.push('Verify API contract hasn\'t changed — check consumers')
	}

	// Deep cascades warrant extra caution
	if (risk.factors.some((f) => f.name === 'deep_cascade')) {
		actions.push('Trace the full dependency chain — effects cascade far from the change')
	}

	return actions
}

/**
 * Format a risk assessment for display.
 */
export function formatRiskAssessment(risk: RiskAssessment): string {
	const indicator =
		risk.level === 'critical'
			? 'CRITICAL'
			: risk.level === 'high'
				? 'HIGH'
				: risk.level === 'medium'
					? 'MEDIUM'
					: 'LOW'

	const lines = [
		`Risk: ${risk.score}/100 (${indicator})`,
		'',
		'Factors:',
		...risk.factors.map((f) => `  [+${f.points}] ${f.description}`),
	]

	return lines.join('\n')
}
