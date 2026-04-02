import type { EdgeKind, GraphEdge, GraphNode, KnowledgeGraph } from '../../types.js'

/**
 * Refines edge semantics beyond what parsers detect statically.
 *
 * Upgrades generic edges (e.g., "calls") to more specific kinds
 * (e.g., "flows_to", "queries", "mutates") based on node metadata.
 */

type EdgeRefinement = {
	edgeId: string
	newKind: EdgeKind
	confidence: number
	reason: string
}

/**
 * Refine edges in the graph using node context.
 */
export function refineEdges(graph: KnowledgeGraph): EdgeRefinement[] {
	const refinements: EdgeRefinement[] = []

	for (const [edgeId, edge] of graph.edges) {
		const source = graph.nodes.get(edge.source)
		const target = graph.nodes.get(edge.target)
		if (!source || !target) continue

		const refinement = refineEdge(edge, source, target)
		if (refinement) refinements.push(refinement)
	}

	return refinements
}

/**
 * Apply refinements to the graph in-place.
 */
export function applyEdgeRefinements(
	graph: KnowledgeGraph,
	refinements: EdgeRefinement[],
	minConfidence = 0.7,
): number {
	let applied = 0

	for (const r of refinements) {
		if (r.confidence < minConfidence) continue

		const edge = graph.edges.get(r.edgeId)
		if (edge && edge.kind !== r.newKind) {
			// Create new edge with refined kind, remove old
			const newEdge: GraphEdge = {
				...edge,
				id: `${edge.source}-${r.newKind}-${edge.target}`,
				kind: r.newKind,
				metadata: {
					...edge.metadata,
					refinedFrom: edge.kind,
					refinementReason: r.reason,
				},
			}

			graph.edges.delete(r.edgeId)

			// Update adjacency indices
			graph.outEdges.get(edge.source)?.delete(r.edgeId)
			graph.inEdges.get(edge.target)?.delete(r.edgeId)

			graph.edges.set(newEdge.id, newEdge)
			if (!graph.outEdges.has(newEdge.source)) {
				graph.outEdges.set(newEdge.source, new Set())
			}
			graph.outEdges.get(newEdge.source)!.add(newEdge.id)
			if (!graph.inEdges.has(newEdge.target)) {
				graph.inEdges.set(newEdge.target, new Set())
			}
			graph.inEdges.get(newEdge.target)!.add(newEdge.id)

			applied++
		}
	}

	return applied
}

function refineEdge(
	edge: GraphEdge,
	source: GraphNode,
	target: GraphNode,
): EdgeRefinement | null {
	// ─── calls → queries (when target is db_table) ──────────────
	if (edge.kind === 'calls' && target.kind === 'db_table') {
		return {
			edgeId: edge.id,
			newKind: 'queries',
			confidence: 0.9,
			reason: 'Call target is a database table',
		}
	}

	// ─── calls → routes_to (when target is route/endpoint) ──────
	if (
		edge.kind === 'calls' &&
		(target.kind === 'route' || target.kind === 'api_endpoint')
	) {
		return {
			edgeId: edge.id,
			newKind: 'routes_to',
			confidence: 0.85,
			reason: 'Call target is a route/endpoint',
		}
	}

	// ─── imports → tested_by (when source is test, target is not) ─
	if (
		edge.kind === 'imports' &&
		(source.kind === 'test_case' || source.kind === 'test_suite') &&
		target.kind !== 'test_case' &&
		target.kind !== 'test_suite'
	) {
		return {
			edgeId: edge.id,
			newKind: 'tests',
			confidence: 0.8,
			reason: 'Test file imports production code',
		}
	}

	// ─── calls → flows_to (when both are functions and data flows) ─
	if (
		edge.kind === 'calls' &&
		source.kind === 'middleware' &&
		(target.kind === 'function' || target.kind === 'middleware')
	) {
		return {
			edgeId: edge.id,
			newKind: 'flows_to',
			confidence: 0.75,
			reason: 'Middleware chain — data flows through',
		}
	}

	// ─── imports → type_of (when target is type/interface) ──────
	if (
		edge.kind === 'imports' &&
		(target.kind === 'type' || target.kind === 'interface')
	) {
		return {
			edgeId: edge.id,
			newKind: 'type_of',
			confidence: 0.8,
			reason: 'Import of type/interface definition',
		}
	}

	return null
}
