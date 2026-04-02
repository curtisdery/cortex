import type { GraphEdge, GraphNode, KnowledgeGraph } from '../types.js'

/**
 * Computes deltas between graph states for reporting
 * what changed during an incremental update.
 */

export type GraphDelta = {
	addedNodes: GraphNode[]
	removedNodes: GraphNode[]
	modifiedNodes: GraphNode[] // Same ID, different contentHash
	addedEdges: GraphEdge[]
	removedEdges: GraphEdge[]
}

/**
 * Compute the delta between two graph snapshots.
 */
export function computeDelta(
	before: KnowledgeGraph,
	after: KnowledgeGraph,
): GraphDelta {
	const addedNodes: GraphNode[] = []
	const removedNodes: GraphNode[] = []
	const modifiedNodes: GraphNode[] = []
	const addedEdges: GraphEdge[] = []
	const removedEdges: GraphEdge[] = []

	// Nodes added or modified
	for (const [id, node] of after.nodes) {
		const prev = before.nodes.get(id)
		if (!prev) {
			addedNodes.push(node)
		} else if (prev.contentHash !== node.contentHash) {
			modifiedNodes.push(node)
		}
	}

	// Nodes removed
	for (const [id, node] of before.nodes) {
		if (!after.nodes.has(id)) {
			removedNodes.push(node)
		}
	}

	// Edges added
	for (const [id, edge] of after.edges) {
		if (!before.edges.has(id)) {
			addedEdges.push(edge)
		}
	}

	// Edges removed
	for (const [id, edge] of before.edges) {
		if (!after.edges.has(id)) {
			removedEdges.push(edge)
		}
	}

	return { addedNodes, removedNodes, modifiedNodes, addedEdges, removedEdges }
}

/**
 * Check if a delta is empty (no changes).
 */
export function isDeltaEmpty(delta: GraphDelta): boolean {
	return (
		delta.addedNodes.length === 0 &&
		delta.removedNodes.length === 0 &&
		delta.modifiedNodes.length === 0 &&
		delta.addedEdges.length === 0 &&
		delta.removedEdges.length === 0
	)
}

/**
 * Format a delta for human-readable display.
 */
export function formatDelta(delta: GraphDelta): string {
	if (isDeltaEmpty(delta)) return 'No changes.'

	const lines: string[] = []

	if (delta.addedNodes.length > 0) {
		lines.push(`Added ${delta.addedNodes.length} nodes:`)
		for (const n of delta.addedNodes.slice(0, 10)) {
			lines.push(`  + ${n.kind} "${n.name}" (${n.filePath})`)
		}
		if (delta.addedNodes.length > 10) {
			lines.push(`  ... and ${delta.addedNodes.length - 10} more`)
		}
	}

	if (delta.removedNodes.length > 0) {
		lines.push(`Removed ${delta.removedNodes.length} nodes:`)
		for (const n of delta.removedNodes.slice(0, 10)) {
			lines.push(`  - ${n.kind} "${n.name}" (${n.filePath})`)
		}
		if (delta.removedNodes.length > 10) {
			lines.push(`  ... and ${delta.removedNodes.length - 10} more`)
		}
	}

	if (delta.modifiedNodes.length > 0) {
		lines.push(`Modified ${delta.modifiedNodes.length} nodes:`)
		for (const n of delta.modifiedNodes.slice(0, 10)) {
			lines.push(`  ~ ${n.kind} "${n.name}" (${n.filePath})`)
		}
		if (delta.modifiedNodes.length > 10) {
			lines.push(`  ... and ${delta.modifiedNodes.length - 10} more`)
		}
	}

	if (delta.addedEdges.length > 0 || delta.removedEdges.length > 0) {
		lines.push(
			`Edges: +${delta.addedEdges.length} / -${delta.removedEdges.length}`,
		)
	}

	return lines.join('\n')
}
