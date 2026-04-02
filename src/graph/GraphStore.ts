import { createHash } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { IndexState, KnowledgeGraph, OrchestratorMetric } from '../types.js'
import { createEmptyGraph, deserializeGraph, serializeGraph } from './serialization.js'

/**
 * File-based graph persistence at ~/.claude/cortex/{project-hash}/
 *
 * Follows the same path-hashing pattern as memdir.
 * Reads are synchronous (matching memdir pattern for prompt building).
 * Writes are synchronous with atomic rename for safety.
 */

function getClaudeHomeDir(): string {
	return join(process.env.HOME ?? process.env.USERPROFILE ?? '~', '.claude')
}

function hashPath(projectRoot: string): string {
	return createHash('sha256').update(projectRoot).digest('hex').slice(0, 16)
}

export function getCortexDir(projectRoot: string): string {
	return join(getClaudeHomeDir(), 'cortex', hashPath(projectRoot))
}

function ensureDir(dir: string): void {
	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true })
	}
}

// ─── Graph Persistence ──────────────────────────────────────────

export function loadGraph(projectRoot: string): KnowledgeGraph {
	const dir = getCortexDir(projectRoot)
	const graphPath = join(dir, 'graph.json')

	if (!existsSync(graphPath)) {
		return createEmptyGraph(projectRoot)
	}

	try {
		const content = readFileSync(graphPath, 'utf-8')
		return deserializeGraph(content)
	} catch {
		return createEmptyGraph(projectRoot)
	}
}

export function saveGraph(
	projectRoot: string,
	graph: KnowledgeGraph,
): void {
	const dir = getCortexDir(projectRoot)
	ensureDir(dir)

	const graphPath = join(dir, 'graph.json')
	const tmpPath = join(dir, 'graph.json.tmp')

	// Atomic write: write to temp, then rename
	const content = serializeGraph(graph)
	writeFileSync(tmpPath, content, 'utf-8')
	renameSync(tmpPath, graphPath)
}

// ─── Index State Persistence ────────────────────────────────────

export function loadIndexState(projectRoot: string): IndexState {
	const dir = getCortexDir(projectRoot)
	const statePath = join(dir, 'index-state.json')

	if (!existsSync(statePath)) {
		return {
			files: {},
			lastFullIndexAt: 0,
			lastIncrementalAt: 0,
		}
	}

	try {
		const content = readFileSync(statePath, 'utf-8')
		return JSON.parse(content)
	} catch {
		return {
			files: {},
			lastFullIndexAt: 0,
			lastIncrementalAt: 0,
		}
	}
}

export function saveIndexState(
	projectRoot: string,
	state: IndexState,
): void {
	const dir = getCortexDir(projectRoot)
	ensureDir(dir)

	const statePath = join(dir, 'index-state.json')
	const tmpPath = join(dir, 'index-state.json.tmp')

	writeFileSync(tmpPath, JSON.stringify(state), 'utf-8')
	renameSync(tmpPath, statePath)
}

// ─── Metrics (Append-Only JSONL) ────────────────────────────────

export function appendMetric(
	projectRoot: string,
	metric: OrchestratorMetric,
): void {
	const dir = getCortexDir(projectRoot)
	ensureDir(dir)

	const metricsPath = join(dir, 'metrics.jsonl')
	const line = JSON.stringify(metric) + '\n'

	// appendFileSync is safe for single-line appends
	const { appendFileSync } = require('fs') as typeof import('fs')
	appendFileSync(metricsPath, line, 'utf-8')
}

export function loadMetrics(projectRoot: string): OrchestratorMetric[] {
	const dir = getCortexDir(projectRoot)
	const metricsPath = join(dir, 'metrics.jsonl')

	if (!existsSync(metricsPath)) return []

	try {
		const content = readFileSync(metricsPath, 'utf-8')
		return content
			.split('\n')
			.filter((line) => line.trim())
			.map((line) => JSON.parse(line))
	} catch {
		return []
	}
}

// ─── Utilities ──────────────────────────────────────────────────

export function graphExists(projectRoot: string): boolean {
	const dir = getCortexDir(projectRoot)
	return existsSync(join(dir, 'graph.json'))
}

export function getGraphStats(projectRoot: string): {
	exists: boolean
	nodeCount: number
	edgeCount: number
	lastUpdated: number | null
} {
	const dir = getCortexDir(projectRoot)
	const graphPath = join(dir, 'graph.json')

	if (!existsSync(graphPath)) {
		return { exists: false, nodeCount: 0, edgeCount: 0, lastUpdated: null }
	}

	try {
		const graph = loadGraph(projectRoot)
		return {
			exists: true,
			nodeCount: graph.nodes.size,
			edgeCount: graph.edges.size,
			lastUpdated: graph.version.lastUpdatedAt,
		}
	} catch {
		return { exists: false, nodeCount: 0, edgeCount: 0, lastUpdated: null }
	}
}
