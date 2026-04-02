import type { ImpactResult, KnowledgeGraph } from '../types.js'
import {
	computeBlastRadius,
	findChangeTarget,
	type BlastRadiusResult,
} from './BlastRadius.js'
import {
	assessRisk,
	formatRiskAssessment,
	suggestActions,
	type RiskAssessment,
} from './RiskScorer.js'

/**
 * Top-level impact analysis engine.
 *
 * Given a description of a planned change, computes:
 * - All affected files, tests, and docs (via blast radius)
 * - Risk score (0-100) with contributing factors
 * - Suggested actions to mitigate risk
 */

export type ImpactAnalysisInput = {
	description: string
	filePath?: string
	entityName?: string
}

/**
 * Run a full impact analysis for a proposed change.
 */
export function analyzeImpact(
	graph: KnowledgeGraph,
	input: ImpactAnalysisInput,
): ImpactResult {
	// Find the target node
	const targetNode = findChangeTarget(
		graph,
		input.filePath,
		input.entityName,
	)

	if (!targetNode) {
		return {
			change: {
				description: input.description,
				filePath: input.filePath ?? '',
				entityName: input.entityName,
			},
			affectedFiles: [],
			affectedTests: [],
			affectedDocs: [],
			riskScore: 0,
			riskFactors: ['Could not find the target entity in the knowledge graph'],
			suggestedActions: [
				'Run /cortex index to update the knowledge graph, then retry',
			],
		}
	}

	// Compute blast radius
	const blastRadius = computeBlastRadius(graph, targetNode)

	// Assess risk
	const risk = assessRisk(graph, targetNode, blastRadius)

	// Generate suggestions
	const actions = suggestActions(risk, blastRadius)

	return {
		change: {
			description: input.description,
			filePath: input.filePath ?? targetNode.filePath,
			entityName: input.entityName ?? targetNode.name,
		},
		affectedFiles: blastRadius.affectedFiles.map((f) => ({
			path: f.path,
			reason: f.reason,
			distance: f.distance,
		})),
		affectedTests: blastRadius.affectedTests.map((t) => ({
			path: t.path,
			testName: t.testName,
			reason: t.reason,
		})),
		affectedDocs: blastRadius.affectedDocs.map((d) => ({
			path: d.path,
			reason: d.reason,
		})),
		riskScore: risk.score,
		riskFactors: risk.factors.map((f) => f.description),
		suggestedActions: actions,
	}
}

/**
 * Format an impact result as human-readable text.
 */
export function formatImpactResult(result: ImpactResult): string {
	const lines: string[] = []

	// Header
	lines.push(`Impact Analysis: ${result.change.description}`)
	lines.push('═'.repeat(60))

	// Target
	if (result.change.entityName) {
		lines.push(
			`Target: ${result.change.entityName} (${result.change.filePath})`,
		)
	} else {
		lines.push(`Target: ${result.change.filePath}`)
	}
	lines.push('')

	// Risk
	const level =
		result.riskScore >= 70
			? 'CRITICAL'
			: result.riskScore >= 45
				? 'HIGH'
				: result.riskScore >= 20
					? 'MEDIUM'
					: 'LOW'
	lines.push(`Risk Score: ${result.riskScore}/100 (${level})`)
	lines.push('')

	// Risk factors
	if (result.riskFactors.length > 0) {
		lines.push('Risk Factors:')
		for (const factor of result.riskFactors) {
			lines.push(`  - ${factor}`)
		}
		lines.push('')
	}

	// Affected files
	if (result.affectedFiles.length > 0) {
		lines.push(`Affected Files (${result.affectedFiles.length}):`)
		for (const file of result.affectedFiles.slice(0, 20)) {
			lines.push(`  [dist=${file.distance}] ${file.path}`)
			lines.push(`           ${file.reason}`)
		}
		if (result.affectedFiles.length > 20) {
			lines.push(`  ... and ${result.affectedFiles.length - 20} more`)
		}
		lines.push('')
	}

	// Affected tests
	if (result.affectedTests.length > 0) {
		lines.push(`Affected Tests (${result.affectedTests.length}):`)
		for (const test of result.affectedTests.slice(0, 15)) {
			lines.push(`  ${test.testName} (${test.path})`)
		}
		if (result.affectedTests.length > 15) {
			lines.push(`  ... and ${result.affectedTests.length - 15} more`)
		}
		lines.push('')
	}

	// Affected docs
	if (result.affectedDocs.length > 0) {
		lines.push(`Affected Documentation (${result.affectedDocs.length}):`)
		for (const doc of result.affectedDocs) {
			lines.push(`  ${doc.path}: ${doc.reason}`)
		}
		lines.push('')
	}

	// Suggested actions
	if (result.suggestedActions.length > 0) {
		lines.push('Suggested Actions:')
		for (const action of result.suggestedActions) {
			lines.push(`  → ${action}`)
		}
	}

	return lines.join('\n')
}
