import type { TaskType } from '../types.js'

/**
 * Classifies tasks into task types for model routing.
 *
 * Uses lightweight heuristics — no model call needed.
 * The goal is to determine the minimum model tier needed
 * for a task before actually calling any model.
 */

type ClassificationInput = {
	// What the user wants to do
	action: string
	// Optional context about the scope
	targetCount?: number
	// Whether the task involves multiple files
	crossFile?: boolean
	// Whether the task requires understanding business logic
	requiresBusinessContext?: boolean
}

/**
 * Classify a task based on its characteristics.
 */
export function classifyTask(input: ClassificationInput): TaskType {
	const action = input.action.toLowerCase()

	// ─── Indexing Tasks ─────────────────────────────────────────
	if (
		action.includes('index') ||
		action.includes('parse') ||
		action.includes('discover')
	) {
		return 'indexing'
	}

	// ─── Classification Tasks ───────────────────────────────────
	if (
		action.includes('classify') ||
		action.includes('categorize') ||
		action.includes('label')
	) {
		return 'classification'
	}

	// ─── Test Tasks ─────────────────────────────────────────────
	if (action.includes('test scaffold') || action.includes('test template')) {
		return 'test_scaffolding'
	}
	if (action.includes('test') || action.includes('generate test')) {
		return 'test_generation'
	}

	// ─── Impact Tasks ───────────────────────────────────────────
	if (
		action.includes('impact') ||
		action.includes('blast radius') ||
		action.includes('what breaks') ||
		action.includes('what if')
	) {
		return 'impact_analysis'
	}

	// ─── Guardian Tasks ─────────────────────────────────────────
	if (action.includes('drift') || action.includes('pattern')) {
		return 'drift_detection'
	}
	if (action.includes('review') || action.includes('pr ')) {
		return 'pr_review'
	}

	// ─── Premium Tasks ──────────────────────────────────────────
	if (
		input.requiresBusinessContext ||
		action.includes('architecture') ||
		action.includes('design')
	) {
		return 'architectural_reasoning'
	}
	if (
		action.includes('trace') ||
		action.includes('flow') ||
		action.includes('end to end')
	) {
		return 'flow_tracing'
	}

	// ─── Cross-file analysis defaults to mid ────────────────────
	if (input.crossFile || (input.targetCount && input.targetCount > 5)) {
		return 'code_analysis'
	}

	// ─── Default: simple query ──────────────────────────────────
	return 'simple_query'
}

/**
 * Estimate the token budget needed for a task type.
 * Returns approximate max output tokens.
 */
export function estimateTokenBudget(taskType: TaskType): number {
	switch (taskType) {
		case 'indexing':
		case 'classification':
		case 'simple_query':
			return 1_000
		case 'test_scaffolding':
			return 2_000
		case 'code_analysis':
		case 'graph_building':
		case 'drift_detection':
			return 4_000
		case 'impact_analysis':
		case 'test_generation':
		case 'pr_review':
			return 8_000
		case 'architectural_reasoning':
		case 'flow_tracing':
		case 'ambiguous_query':
			return 16_000
	}
}
