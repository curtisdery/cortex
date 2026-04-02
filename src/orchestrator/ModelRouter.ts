import type { ModelTier, RoutingDecision, RoutingRule, TaskType } from '../types.js'

/**
 * Routes Cortex tasks to the appropriate model tier.
 *
 * Uses the existing model resolution functions from the CLI:
 * - getSmallFastModel() for Haiku (fast tier)
 * - getDefaultSonnetModel() for Sonnet (mid tier)
 * - getDefaultOpusModel() for Opus (premium tier)
 *
 * The orchestrator ONLY controls model selection within Cortex's own
 * forked agent calls. It never overrides the user's main loop model.
 */

// Default routing matrix
const DEFAULT_ROUTING: Record<TaskType, ModelTier> = {
	indexing: 'fast',
	classification: 'fast',
	simple_query: 'fast',
	test_scaffolding: 'fast',
	code_analysis: 'mid',
	graph_building: 'mid',
	impact_analysis: 'mid',
	test_generation: 'mid',
	drift_detection: 'mid',
	pr_review: 'mid',
	architectural_reasoning: 'premium',
	flow_tracing: 'premium',
	ambiguous_query: 'premium',
}

/**
 * Route a task to the appropriate model tier.
 * User-configured overrides take precedence over defaults.
 */
export function routeTask(
	taskType: TaskType,
	userRules?: RoutingRule[],
): RoutingDecision {
	// Check user-configured overrides first
	const userRule = userRules?.find((r) => r.taskType === taskType)
	if (userRule) {
		return resolveDecision(taskType, userRule.tier, 'user_override')
	}

	// Apply default routing matrix
	const defaultTier = DEFAULT_ROUTING[taskType]
	return resolveDecision(taskType, defaultTier, 'default_routing')
}

/**
 * Resolve a tier to an actual model name using the CLI's model functions.
 */
function resolveDecision(
	taskType: TaskType,
	tier: ModelTier,
	reason: string,
): RoutingDecision {
	const resolvedModel = resolveModelForTier(tier)

	return {
		taskType,
		selectedTier: tier,
		resolvedModel,
		reason,
	}
}

/**
 * Resolve a tier to an actual model name.
 * Uses env vars for model names, with sensible defaults.
 */
function resolveModelForTier(tier: ModelTier): string {
	switch (tier) {
		case 'fast':
			return process.env.CORTEX_MODEL_FAST ?? process.env.ANTHROPIC_SMALL_FAST_MODEL ?? 'claude-haiku-4-5'
		case 'mid':
			return process.env.CORTEX_MODEL_MID ?? process.env.ANTHROPIC_DEFAULT_SONNET_MODEL ?? 'claude-sonnet-4-5'
		case 'premium':
			return process.env.CORTEX_MODEL_PREMIUM ?? process.env.ANTHROPIC_DEFAULT_OPUS_MODEL ?? 'claude-opus-4-5'
	}
}

/**
 * Get the default routing for a task type.
 */
export function getDefaultTier(taskType: TaskType): ModelTier {
	return DEFAULT_ROUTING[taskType]
}

/**
 * Get all default routing entries.
 */
export function getDefaultRoutingMatrix(): Record<TaskType, ModelTier> {
	return { ...DEFAULT_ROUTING }
}

/**
 * Classify whether a natural language query needs fast, mid, or premium.
 * Simple heuristic based on query complexity indicators.
 */
export function classifyQueryComplexity(query: string): TaskType {
	const lower = query.toLowerCase()

	// Premium: architectural, flow, complex reasoning
	if (
		lower.includes('architecture') ||
		lower.includes('design') ||
		lower.includes('flow') ||
		lower.includes('trace') ||
		lower.includes('what happens when') ||
		lower.includes('end to end') ||
		lower.includes('end-to-end')
	) {
		return 'flow_tracing'
	}

	// Mid: analysis, relationships, comparisons
	if (
		lower.includes('depend') ||
		lower.includes('import') ||
		lower.includes('call') ||
		lower.includes('use') ||
		lower.includes('relationship') ||
		lower.includes('connect') ||
		lower.includes('affect')
	) {
		return 'code_analysis'
	}

	// Fast: simple lookups
	return 'simple_query'
}
