import type { GraphEdge, GraphNode, KnowledgeGraph, ParseResult } from '../types.js'
import { addEdgeToGraph, addNodeToGraph, createEmptyGraph } from './serialization.js'

/**
 * Assembles a KnowledgeGraph from multiple ParseResults.
 *
 * Handles:
 * - Deduplication of nodes by ID
 * - Cross-file edge resolution (import targets → actual node IDs)
 * - File-level "contains" edges
 */
export function buildGraph(
	projectRoot: string,
	parseResults: Map<string, ParseResult>,
): KnowledgeGraph {
	const graph = createEmptyGraph(projectRoot)

	// Phase 1: Add all nodes from all files
	for (const [, result] of parseResults) {
		for (const node of result.nodes) {
			addNodeToGraph(graph, node)
		}
	}

	// Build name→nodeId index for O(1) edge resolution (replaces O(N) scan)
	const nameIndex = new Map<string, string[]>()
	for (const [nodeId, node] of graph.nodes) {
		if (!nameIndex.has(node.name)) nameIndex.set(node.name, [])
		nameIndex.get(node.name)!.push(nodeId)
	}

	// Phase 2: Add all edges, resolving cross-file references
	for (const [, result] of parseResults) {
		for (const edge of result.edges) {
			// Only add edges whose source and target exist in the graph
			if (graph.nodes.has(edge.source) && graph.nodes.has(edge.target)) {
				addEdgeToGraph(graph, edge)
			} else {
				// Try to resolve unresolved targets by name matching (O(1) via index)
				const resolvedEdge = tryResolveEdge(graph, edge, nameIndex)
				if (resolvedEdge) {
					addEdgeToGraph(graph, resolvedEdge)
				}
			}
		}
	}

	// Phase 3: Build file→entity "contains" edges
	addContainsEdges(graph)

	graph.version.indexingStatus = 'idle'
	return graph
}

/**
 * Merge new parse results into an existing graph.
 * Used for incremental updates — removes old nodes from the file,
 * then adds new ones.
 */
export function mergeIntoGraph(
	graph: KnowledgeGraph,
	filePath: string,
	result: ParseResult,
	oldNodeIds: string[],
): void {
	// Remove old nodes from this file
	const { removeNodeFromGraph } = require('./serialization.js') as typeof import('./serialization.js')
	for (const nodeId of oldNodeIds) {
		removeNodeFromGraph(graph, nodeId)
	}

	// Add new nodes
	for (const node of result.nodes) {
		addNodeToGraph(graph, node)
	}

	// Add new edges (only if both endpoints exist)
	for (const edge of result.edges) {
		if (graph.nodes.has(edge.source) && graph.nodes.has(edge.target)) {
			addEdgeToGraph(graph, edge)
		} else {
			const resolved = tryResolveEdge(graph, edge)
			if (resolved) {
				addEdgeToGraph(graph, resolved)
			}
		}
	}
}

/**
 * Try to resolve an edge where the target doesn't exist by matching
 * the target name against the name index.
 * Uses O(1) index lookup instead of O(N) full-graph scan.
 */
function tryResolveEdge(
	graph: KnowledgeGraph,
	edge: GraphEdge,
	nameIndex: Map<string, string[]>,
): GraphEdge | null {
	// If source doesn't exist, can't resolve
	if (!graph.nodes.has(edge.source)) return null

	// Extract the name from the target ID (format: kind:path:name)
	const parts = edge.target.split(':')
	const targetName = parts[parts.length - 1]
	if (!targetName) return null

	// Find a node with matching name via index (O(1))
	const candidates = nameIndex.get(targetName) ?? []
	for (const nodeId of candidates) {
		if (nodeId !== edge.source) {
			return {
				...edge,
				id: `${edge.source}-${edge.kind}-${nodeId}`,
				target: nodeId,
			}
		}
	}

	return null
}

/**
 * Add "contains" edges from file nodes to their child entities.
 */
function addContainsEdges(graph: KnowledgeGraph): void {
	const fileNodes = new Map<string, GraphNode>()

	// Collect file nodes
	for (const [id, node] of graph.nodes) {
		if (node.kind === 'file') {
			fileNodes.set(node.filePath, node)
		}
	}

	// For each non-file node, create a "contains" edge from its file
	for (const [nodeId, node] of graph.nodes) {
		if (node.kind === 'file') continue

		const fileNode = fileNodes.get(node.filePath)
		if (!fileNode) continue

		const edgeId = `${fileNode.id}-contains-${nodeId}`
		if (!graph.edges.has(edgeId)) {
			addEdgeToGraph(graph, {
				id: edgeId,
				source: fileNode.id,
				target: nodeId,
				kind: 'contains',
				metadata: {},
				lastIndexedAt: Date.now(),
			})
		}
	}
}
