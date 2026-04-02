import type { GraphNode, KnowledgeGraph, TestCandidate } from '../types.js'
import { getNeighbors, getTransitiveDependencies } from '../graph/traversal.js'
import type { UntestedEntity } from './TestDiscovery.js'

/**
 * Ranks untested code by importance, determining what to test first.
 *
 * Scoring:
 *   +30  Critical path (reachable from route/API endpoint)
 *   +20  High fanout (many callers)
 *   +15  Recently changed (file modified within 7 days via git)
 *   +10  Zero test coverage in the file
 *   +10  High complexity (many outgoing edges)
 *   +5   Database mutation (writes to DB)
 */

/**
 * Prioritize untested entities and return ranked TestCandidates.
 */
export function prioritizeTests(
	graph: KnowledgeGraph,
	untested: UntestedEntity[],
	options: {
		maxCandidates?: number
		recentlyChangedFiles?: Set<string>
	} = {},
): TestCandidate[] {
	const max = options.maxCandidates ?? 20
	const recentFiles = options.recentlyChangedFiles ?? new Set()

	// Pre-compute: which nodes are on critical paths (reachable from routes/endpoints)
	const criticalNodes = computeCriticalPathNodes(graph)

	const candidates: TestCandidate[] = untested
		.filter((e) => !e.hasExistingTests)
		.map((entity) => {
			const { node, callerCount } = entity
			const reasons: string[] = []
			let priority = 0

			// Critical path bonus
			if (criticalNodes.has(node.id)) {
				priority += 30
				reasons.push('On critical path (reachable from route/endpoint)')
			}

			// High fanout bonus
			if (callerCount >= 10) {
				priority += 20
				reasons.push(`High fanout: ${callerCount} callers`)
			} else if (callerCount >= 5) {
				priority += 12
				reasons.push(`${callerCount} callers`)
			} else if (callerCount >= 2) {
				priority += 5
				reasons.push(`${callerCount} callers`)
			}

			// Recently changed bonus
			if (recentFiles.has(node.filePath)) {
				priority += 15
				reasons.push('Recently modified')
			}

			// No tests in file at all
			const fileHasAnyTests = untested.some(
				(e) =>
					e.node.filePath === node.filePath && e.hasExistingTests,
			)
			if (!fileHasAnyTests) {
				priority += 10
				reasons.push('File has zero test coverage')
			}

			// Complexity: count outgoing edges (calls, queries, mutates)
			const outgoing = getNeighbors(graph, node.id, 'outgoing', [
				'calls',
				'queries',
				'mutates',
				'reads_env',
			])
			if (outgoing.length >= 5) {
				priority += 10
				reasons.push(`Complex: ${outgoing.length} dependencies`)
			} else if (outgoing.length >= 3) {
				priority += 5
				reasons.push(`${outgoing.length} dependencies`)
			}

			// Database mutation bonus
			const dbWrites = getNeighbors(graph, node.id, 'outgoing', [
				'mutates',
			])
			if (dbWrites.length > 0) {
				priority += 5
				reasons.push('Writes to database')
			}

			// Gather call sites for contract inference
			const callSites = getNeighbors(graph, node.id, 'incoming', [
				'calls',
			])

			// Gather existing tests (even partial)
			const existingTests = getNeighbors(graph, node.id, 'incoming', [
				'tests',
				'tested_by',
			])

			return {
				nodeId: node.id,
				node,
				priority,
				reasons,
				callSites,
				existingTests,
			}
		})
		.sort((a, b) => b.priority - a.priority)
		.slice(0, max)

	return candidates
}

/**
 * Compute the set of node IDs that are on "critical paths" —
 * reachable from route or api_endpoint nodes.
 */
function computeCriticalPathNodes(graph: KnowledgeGraph): Set<string> {
	const critical = new Set<string>()

	for (const node of graph.nodes.values()) {
		if (node.kind !== 'route' && node.kind !== 'api_endpoint') continue

		critical.add(node.id)

		// Get everything reachable from this route
		const reachable = getTransitiveDependencies(
			graph,
			node.id,
			'outgoing',
			['calls', 'routes_to', 'flows_to'],
			8, // Limit depth to keep it practical
		)

		for (const [id] of reachable) {
			critical.add(id)
		}
	}

	return critical
}

/**
 * Format prioritized candidates for display.
 */
export function formatPrioritizedCandidates(
	candidates: TestCandidate[],
): string {
	if (candidates.length === 0) return 'No untested code found.'

	const lines = [
		`Top ${candidates.length} untested entities (by priority):`,
		'',
	]

	for (let i = 0; i < candidates.length; i++) {
		const c = candidates[i]!
		lines.push(
			`${(i + 1).toString().padStart(2)}. [${c.priority}pts] ${c.node.kind} "${c.node.name}" (${c.node.filePath}${c.node.startLine ? `:${c.node.startLine}` : ''})`,
		)
		for (const reason of c.reasons) {
			lines.push(`      - ${reason}`)
		}
	}

	return lines.join('\n')
}
