import type { EdgeKind, GraphEdge, GraphNode, KnowledgeGraph } from '../types.js'

export type TraversalDirection = 'outgoing' | 'incoming' | 'both'

export type PathResult = {
	nodes: GraphNode[]
	edges: GraphEdge[]
	distance: number
}

/**
 * Get direct neighbors of a node in the given direction, optionally filtered by edge kinds.
 */
export function getNeighbors(
	graph: KnowledgeGraph,
	nodeId: string,
	direction: TraversalDirection,
	edgeKinds?: EdgeKind[],
): GraphNode[] {
	const neighborIds = new Set<string>()

	if (direction === 'outgoing' || direction === 'both') {
		const outEdgeIds = graph.outEdges.get(nodeId) ?? new Set()
		for (const edgeId of outEdgeIds) {
			const edge = graph.edges.get(edgeId)
			if (edge && (!edgeKinds || edgeKinds.includes(edge.kind))) {
				neighborIds.add(edge.target)
			}
		}
	}

	if (direction === 'incoming' || direction === 'both') {
		const inEdgeIds = graph.inEdges.get(nodeId) ?? new Set()
		for (const edgeId of inEdgeIds) {
			const edge = graph.edges.get(edgeId)
			if (edge && (!edgeKinds || edgeKinds.includes(edge.kind))) {
				neighborIds.add(edge.source)
			}
		}
	}

	const results: GraphNode[] = []
	for (const id of neighborIds) {
		const node = graph.nodes.get(id)
		if (node) results.push(node)
	}
	return results
}

/**
 * BFS shortest path between two nodes. Returns null if no path exists.
 */
export function findShortestPath(
	graph: KnowledgeGraph,
	fromId: string,
	toId: string,
	maxDepth = 10,
	edgeKinds?: EdgeKind[],
): PathResult | null {
	if (fromId === toId) {
		const node = graph.nodes.get(fromId)
		return node ? { nodes: [node], edges: [], distance: 0 } : null
	}

	const visited = new Set<string>([fromId])
	const parent = new Map<string, { nodeId: string; edgeId: string }>()
	const queue: Array<{ nodeId: string; depth: number }> = [
		{ nodeId: fromId, depth: 0 },
	]

	while (queue.length > 0) {
		const { nodeId, depth } = queue.shift()!
		if (depth >= maxDepth) continue

		const outEdgeIds = graph.outEdges.get(nodeId) ?? new Set()
		for (const edgeId of outEdgeIds) {
			const edge = graph.edges.get(edgeId)
			if (!edge || (edgeKinds && !edgeKinds.includes(edge.kind))) continue
			if (visited.has(edge.target)) continue

			visited.add(edge.target)
			parent.set(edge.target, { nodeId, edgeId })

			if (edge.target === toId) {
				return reconstructPath(graph, fromId, toId, parent)
			}

			queue.push({ nodeId: edge.target, depth: depth + 1 })
		}
	}

	return null
}

function reconstructPath(
	graph: KnowledgeGraph,
	fromId: string,
	toId: string,
	parent: Map<string, { nodeId: string; edgeId: string }>,
): PathResult {
	const nodeIds: string[] = [toId]
	const edgeIds: string[] = []
	let current = toId

	while (current !== fromId) {
		const p = parent.get(current)!
		edgeIds.unshift(p.edgeId)
		nodeIds.unshift(p.nodeId)
		current = p.nodeId
	}

	return {
		nodes: nodeIds
			.map((id) => graph.nodes.get(id))
			.filter(Boolean) as GraphNode[],
		edges: edgeIds
			.map((id) => graph.edges.get(id))
			.filter(Boolean) as GraphEdge[],
		distance: edgeIds.length,
	}
}

/**
 * Get all nodes reachable from a starting node via transitive traversal.
 */
export function getTransitiveDependencies(
	graph: KnowledgeGraph,
	nodeId: string,
	direction: TraversalDirection,
	edgeKinds?: EdgeKind[],
	maxDepth = 20,
): Map<string, { node: GraphNode; distance: number }> {
	const result = new Map<string, { node: GraphNode; distance: number }>()
	const visited = new Set<string>([nodeId])
	const queue: Array<{ id: string; depth: number }> = [
		{ id: nodeId, depth: 0 },
	]

	while (queue.length > 0) {
		const { id, depth } = queue.shift()!
		if (depth >= maxDepth) continue

		const edgeIds: string[] = []

		if (direction === 'outgoing' || direction === 'both') {
			for (const eid of graph.outEdges.get(id) ?? new Set()) {
				edgeIds.push(eid)
			}
		}
		if (direction === 'incoming' || direction === 'both') {
			for (const eid of graph.inEdges.get(id) ?? new Set()) {
				edgeIds.push(eid)
			}
		}

		for (const edgeId of edgeIds) {
			const edge = graph.edges.get(edgeId)
			if (!edge || (edgeKinds && !edgeKinds.includes(edge.kind))) continue

			const nextId = edge.source === id ? edge.target : edge.source
			if (visited.has(nextId)) continue
			visited.add(nextId)

			const node = graph.nodes.get(nextId)
			if (node) {
				result.set(nextId, { node, distance: depth + 1 })
				queue.push({ id: nextId, depth: depth + 1 })
			}
		}
	}

	return result
}

/**
 * Follow data flow edges from a starting node.
 */
export function traceDataFlow(
	graph: KnowledgeGraph,
	fromId: string,
	maxDepth = 15,
): GraphNode[] {
	const deps = getTransitiveDependencies(
		graph,
		fromId,
		'outgoing',
		['flows_to', 'calls', 'routes_to', 'queries', 'mutates'],
		maxDepth,
	)
	return Array.from(deps.values())
		.sort((a, b) => a.distance - b.distance)
		.map((d) => d.node)
}

/**
 * Find cycles in the graph for given edge kinds.
 */
export function findCycles(
	graph: KnowledgeGraph,
	edgeKinds?: EdgeKind[],
): string[][] {
	const cycles: string[][] = []
	const visited = new Set<string>()
	const stack = new Set<string>()
	// Mutable path array — push/pop instead of copying per recursion
	const path: string[] = []

	function dfs(nodeId: string): void {
		if (stack.has(nodeId)) {
			const cycleStart = path.indexOf(nodeId)
			if (cycleStart !== -1) {
				cycles.push(path.slice(cycleStart))
			}
			return
		}
		if (visited.has(nodeId)) return

		visited.add(nodeId)
		stack.add(nodeId)
		path.push(nodeId)

		for (const edgeId of graph.outEdges.get(nodeId) ?? new Set()) {
			const edge = graph.edges.get(edgeId)
			if (!edge || (edgeKinds && !edgeKinds.includes(edge.kind))) continue
			dfs(edge.target)
		}

		path.pop()
		stack.delete(nodeId)
	}

	for (const nodeId of graph.nodes.keys()) {
		if (!visited.has(nodeId)) {
			dfs(nodeId)
		}
	}

	return cycles
}

/**
 * Extract an induced subgraph containing only the specified nodes
 * and edges between them.
 */
export function getSubgraph(
	graph: KnowledgeGraph,
	nodeIds: Set<string>,
): { nodes: GraphNode[]; edges: GraphEdge[] } {
	const nodes: GraphNode[] = []
	const edges: GraphEdge[] = []

	for (const id of nodeIds) {
		const node = graph.nodes.get(id)
		if (node) nodes.push(node)
	}

	for (const edge of graph.edges.values()) {
		if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
			edges.push(edge)
		}
	}

	return { nodes, edges }
}

/**
 * Find all nodes of a specific kind.
 */
export function findNodesByKind(
	graph: KnowledgeGraph,
	kind: GraphNode['kind'],
): GraphNode[] {
	const results: GraphNode[] = []
	for (const node of graph.nodes.values()) {
		if (node.kind === kind) results.push(node)
	}
	return results
}

/**
 * Find nodes by file path (exact or prefix match).
 */
export function findNodesByFile(
	graph: KnowledgeGraph,
	filePath: string,
): GraphNode[] {
	const results: GraphNode[] = []
	for (const node of graph.nodes.values()) {
		if (node.filePath === filePath) results.push(node)
	}
	return results
}

/**
 * Find nodes by name (case-insensitive substring match).
 */
export function findNodesByName(
	graph: KnowledgeGraph,
	name: string,
): GraphNode[] {
	const lower = name.toLowerCase()
	const results: GraphNode[] = []
	for (const node of graph.nodes.values()) {
		if (node.name.toLowerCase().includes(lower)) results.push(node)
	}
	return results
}
