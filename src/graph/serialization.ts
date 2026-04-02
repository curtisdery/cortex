import type {
	GraphEdge,
	GraphNode,
	GraphVersion,
	KnowledgeGraph,
} from '../types.js'

const CURRENT_SCHEMA_VERSION = 1

type SerializedGraph = {
	version: GraphVersion
	nodes: Record<string, GraphNode>
	edges: Record<string, GraphEdge>
}

export function serializeGraph(graph: KnowledgeGraph): string {
	const serialized: SerializedGraph = {
		version: {
			...graph.version,
			lastUpdatedAt: Date.now(),
			nodeCount: graph.nodes.size,
			edgeCount: graph.edges.size,
		},
		nodes: Object.fromEntries(graph.nodes),
		edges: Object.fromEntries(graph.edges),
	}
	return JSON.stringify(serialized)
}

export function deserializeGraph(json: string): KnowledgeGraph {
	const parsed: SerializedGraph = JSON.parse(json)

	if (parsed.version.schema > CURRENT_SCHEMA_VERSION) {
		throw new Error(
			`Graph schema version ${parsed.version.schema} is newer than supported version ${CURRENT_SCHEMA_VERSION}. Please update Cortex.`,
		)
	}

	const nodes = new Map(Object.entries(parsed.nodes))
	const edges = new Map(Object.entries(parsed.edges))

	// Rebuild adjacency indices from edges
	const outEdges = new Map<string, Set<string>>()
	const inEdges = new Map<string, Set<string>>()

	for (const [edgeId, edge] of edges) {
		if (!outEdges.has(edge.source)) {
			outEdges.set(edge.source, new Set())
		}
		outEdges.get(edge.source)!.add(edgeId)

		if (!inEdges.has(edge.target)) {
			inEdges.set(edge.target, new Set())
		}
		inEdges.get(edge.target)!.add(edgeId)
	}

	return {
		version: parsed.version,
		nodes,
		edges,
		outEdges,
		inEdges,
	}
}

export function createEmptyGraph(projectRoot: string): KnowledgeGraph {
	return {
		version: {
			schema: CURRENT_SCHEMA_VERSION,
			createdAt: Date.now(),
			lastUpdatedAt: Date.now(),
			nodeCount: 0,
			edgeCount: 0,
			indexingStatus: 'idle',
			projectRoot,
		},
		nodes: new Map(),
		edges: new Map(),
		outEdges: new Map(),
		inEdges: new Map(),
	}
}

export function addNodeToGraph(graph: KnowledgeGraph, node: GraphNode): void {
	graph.nodes.set(node.id, node)
	if (!graph.outEdges.has(node.id)) {
		graph.outEdges.set(node.id, new Set())
	}
	if (!graph.inEdges.has(node.id)) {
		graph.inEdges.set(node.id, new Set())
	}
}

export function addEdgeToGraph(graph: KnowledgeGraph, edge: GraphEdge): void {
	graph.edges.set(edge.id, edge)

	if (!graph.outEdges.has(edge.source)) {
		graph.outEdges.set(edge.source, new Set())
	}
	graph.outEdges.get(edge.source)!.add(edge.id)

	if (!graph.inEdges.has(edge.target)) {
		graph.inEdges.set(edge.target, new Set())
	}
	graph.inEdges.get(edge.target)!.add(edge.id)
}

export function removeNodeFromGraph(
	graph: KnowledgeGraph,
	nodeId: string,
): void {
	// Remove all edges connected to this node
	const outgoing = graph.outEdges.get(nodeId) ?? new Set()
	const incoming = graph.inEdges.get(nodeId) ?? new Set()

	for (const edgeId of outgoing) {
		const edge = graph.edges.get(edgeId)
		if (edge) {
			graph.inEdges.get(edge.target)?.delete(edgeId)
		}
		graph.edges.delete(edgeId)
	}
	for (const edgeId of incoming) {
		const edge = graph.edges.get(edgeId)
		if (edge) {
			graph.outEdges.get(edge.source)?.delete(edgeId)
		}
		graph.edges.delete(edgeId)
	}

	graph.outEdges.delete(nodeId)
	graph.inEdges.delete(nodeId)
	graph.nodes.delete(nodeId)
}
