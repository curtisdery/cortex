import type { ModelTier, OrchestratorMetric, TaskType } from '../types.js'
import { appendMetric, loadMetrics } from '../graph/GraphStore.js'

/**
 * Tracks per-model latency, cost, and quality metrics for Cortex operations.
 * Metrics are stored as append-only JSONL in ~/.claude/cortex/{hash}/metrics.jsonl.
 */

/**
 * Record a completed Cortex operation.
 */
export function recordMetric(
	projectRoot: string,
	metric: Omit<OrchestratorMetric, 'timestamp'>,
): void {
	appendMetric(projectRoot, {
		...metric,
		timestamp: Date.now(),
	})
}

/**
 * Create a metric tracker that starts timing on creation
 * and records the metric when complete() is called.
 */
export function startMetricTimer(
	projectRoot: string,
	taskType: TaskType,
	model: string,
	tier: ModelTier,
): MetricTimer {
	const startTime = Date.now()

	return {
		complete(result: {
			inputTokens: number
			outputTokens: number
			success: boolean
			qualityScore?: number
		}) {
			const latencyMs = Date.now() - startTime
			const estimatedCostUsd = estimateCost(
				model,
				result.inputTokens,
				result.outputTokens,
			)

			recordMetric(projectRoot, {
				taskType,
				model,
				tier,
				latencyMs,
				inputTokens: result.inputTokens,
				outputTokens: result.outputTokens,
				estimatedCostUsd,
				success: result.success,
				qualityScore: result.qualityScore,
			})

			return { latencyMs, estimatedCostUsd }
		},
	}
}

export type MetricTimer = {
	complete(result: {
		inputTokens: number
		outputTokens: number
		success: boolean
		qualityScore?: number
	}): { latencyMs: number; estimatedCostUsd: number }
}

// ─── Aggregation ────────────────────────────────────────────────

export type MetricsSummary = {
	totalCalls: number
	totalCostUsd: number
	totalLatencyMs: number
	averageLatencyMs: number
	successRate: number
	byModel: Record<
		string,
		{
			calls: number
			costUsd: number
			avgLatencyMs: number
			successRate: number
		}
	>
	byTaskType: Record<
		string,
		{
			calls: number
			costUsd: number
			avgLatencyMs: number
		}
	>
}

/**
 * Get aggregated metrics summary, optionally filtered by time range.
 */
export function getMetricsSummary(
	projectRoot: string,
	since?: number,
): MetricsSummary {
	let metrics = loadMetrics(projectRoot)

	if (since) {
		metrics = metrics.filter((m) => m.timestamp >= since)
	}

	if (metrics.length === 0) {
		return {
			totalCalls: 0,
			totalCostUsd: 0,
			totalLatencyMs: 0,
			averageLatencyMs: 0,
			successRate: 0,
			byModel: {},
			byTaskType: {},
		}
	}

	const totalCalls = metrics.length
	const totalCostUsd = metrics.reduce((sum, m) => sum + m.estimatedCostUsd, 0)
	const totalLatencyMs = metrics.reduce((sum, m) => sum + m.latencyMs, 0)
	const successCount = metrics.filter((m) => m.success).length

	// Group by model
	const byModel: MetricsSummary['byModel'] = {}
	for (const m of metrics) {
		if (!byModel[m.model]) {
			byModel[m.model] = { calls: 0, costUsd: 0, avgLatencyMs: 0, successRate: 0 }
		}
		const entry = byModel[m.model]!
		entry.calls++
		entry.costUsd += m.estimatedCostUsd
		entry.avgLatencyMs += m.latencyMs
	}
	for (const entry of Object.values(byModel)) {
		entry.avgLatencyMs = Math.round(entry.avgLatencyMs / entry.calls)
		entry.successRate =
			metrics.filter(
				(m) => m.model === Object.keys(byModel).find((k) => byModel[k] === entry) && m.success,
			).length / entry.calls
	}

	// Group by task type
	const byTaskType: MetricsSummary['byTaskType'] = {}
	for (const m of metrics) {
		if (!byTaskType[m.taskType]) {
			byTaskType[m.taskType] = { calls: 0, costUsd: 0, avgLatencyMs: 0 }
		}
		const entry = byTaskType[m.taskType]!
		entry.calls++
		entry.costUsd += m.estimatedCostUsd
		entry.avgLatencyMs += m.latencyMs
	}
	for (const entry of Object.values(byTaskType)) {
		entry.avgLatencyMs = Math.round(entry.avgLatencyMs / entry.calls)
	}

	return {
		totalCalls,
		totalCostUsd,
		totalLatencyMs,
		averageLatencyMs: Math.round(totalLatencyMs / totalCalls),
		successRate: successCount / totalCalls,
		byModel,
		byTaskType,
	}
}

// ─── Cost Estimation ────────────────────────────────────────────

// Approximate costs per 1M tokens (USD) — conservative estimates
const MODEL_COSTS: Record<string, { input: number; output: number }> = {
	// Haiku tier
	haiku: { input: 0.25, output: 1.25 },
	// Sonnet tier
	sonnet: { input: 3.0, output: 15.0 },
	// Opus tier
	opus: { input: 15.0, output: 75.0 },
}

function estimateCost(
	model: string,
	inputTokens: number,
	outputTokens: number,
): number {
	const lower = model.toLowerCase()
	let costs = MODEL_COSTS.haiku! // default to cheapest

	if (lower.includes('opus')) {
		costs = MODEL_COSTS.opus!
	} else if (lower.includes('sonnet')) {
		costs = MODEL_COSTS.sonnet!
	}

	return (
		(inputTokens / 1_000_000) * costs.input +
		(outputTokens / 1_000_000) * costs.output
	)
}

/**
 * Estimate the cost for a task type based on historical data.
 */
export function estimateTaskCost(
	projectRoot: string,
	taskType: TaskType,
): number | null {
	const metrics = loadMetrics(projectRoot).filter(
		(m) => m.taskType === taskType,
	)
	if (metrics.length === 0) return null

	const avgCost =
		metrics.reduce((sum, m) => sum + m.estimatedCostUsd, 0) / metrics.length
	return avgCost
}
