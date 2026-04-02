import type { ModelTier, RoutingRule, TaskType } from '../types.js'

/**
 * User-configurable routing overrides.
 *
 * Loaded from settings.cortex.modelRouting in settings.json.
 * Format: { "taskType": "tier" } e.g. { "test_generation": "premium" }
 */

const VALID_TASK_TYPES = new Set<TaskType>([
	'indexing',
	'classification',
	'simple_query',
	'code_analysis',
	'graph_building',
	'impact_analysis',
	'test_scaffolding',
	'test_generation',
	'architectural_reasoning',
	'flow_tracing',
	'ambiguous_query',
	'drift_detection',
	'pr_review',
])

const VALID_TIERS = new Set<ModelTier>(['fast', 'mid', 'premium'])

/**
 * Parse routing rules from settings.cortex.modelRouting.
 * Validates and returns only valid entries.
 */
export function parseRoutingRules(
	raw: Record<string, string> | undefined,
): RoutingRule[] {
	if (!raw) return []

	const rules: RoutingRule[] = []
	for (const [taskType, tier] of Object.entries(raw)) {
		if (
			VALID_TASK_TYPES.has(taskType as TaskType) &&
			VALID_TIERS.has(tier as ModelTier)
		) {
			rules.push({
				taskType: taskType as TaskType,
				tier: tier as ModelTier,
			})
		}
	}
	return rules
}

/**
 * Format routing rules for display.
 */
export function formatRoutingRules(rules: RoutingRule[]): string {
	if (rules.length === 0) return 'No custom routing rules configured.'

	return rules
		.map((r) => `  ${r.taskType}: ${r.tier}`)
		.join('\n')
}

/**
 * Get a display-friendly routing table showing defaults and overrides.
 */
export function formatRoutingTable(
	userRules?: RoutingRule[],
): string {
	const { getDefaultRoutingMatrix } = require('./ModelRouter.js') as typeof import('./ModelRouter.js')
	const defaults = getDefaultRoutingMatrix()
	const overrides = new Map(userRules?.map((r) => [r.taskType, r.tier]))

	const lines: string[] = ['Task Type                     | Tier    | Source']
	lines.push('─'.repeat(55))

	for (const [taskType, defaultTier] of Object.entries(defaults)) {
		const override = overrides.get(taskType as TaskType)
		const tier = override ?? defaultTier
		const source = override ? 'user' : 'default'
		const marker = override ? ' *' : ''
		lines.push(
			`${taskType.padEnd(30)}| ${(tier + marker).padEnd(8)}| ${source}`,
		)
	}

	if (overrides.size > 0) {
		lines.push('')
		lines.push('* = user override')
	}

	return lines.join('\n')
}
