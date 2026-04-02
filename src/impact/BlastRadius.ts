import type { GraphNode, KnowledgeGraph } from '../types.js'
import {
	findNodesByFile,
	findNodesByName,
	findShortestPath,
	getNeighbors,
	getTransitiveDependencies,
} from '../graph/traversal.js'

/**
 * Computes the blast radius of a proposed change —
 * all files, tests, and docs that would be affected.
 */

export type AffectedFile = {
	path: string
	reason: string
	distance: number
	nodes: GraphNode[]
}

export type AffectedTest = {
	path: string
	testName: string
	reason: string
	distance: number
}

export type AffectedDoc = {
	path: string
	reason: string
}

export type BlastRadiusResult = {
	targetNode: GraphNode | null
	affectedFiles: AffectedFile[]
	affectedTests: AffectedTest[]
	affectedDocs: AffectedDoc[]
	totalAffectedNodes: number
}

/**
 * Find the target node for a change description.
 * Tries entity name first, then falls back to file path.
 */
export function findChangeTarget(
	graph: KnowledgeGraph,
	filePath?: string,
	entityName?: string,
): GraphNode | null {
	// Try entity name first (more specific)
	if (entityName) {
		const byName = findNodesByName(graph, entityName)
		if (byName.length > 0) {
			// Prefer match in the specified file
			if (filePath) {
				const inFile = byName.find((n) => n.filePath === filePath)
				if (inFile) return inFile
			}
			return byName[0]!
		}
	}

	// Fall back to file node
	if (filePath) {
		const fileNodes = findNodesByFile(graph, filePath).filter(
			(n) => n.kind === 'file',
		)
		if (fileNodes.length > 0) return fileNodes[0]!
	}

	return null
}

/**
 * Compute the full blast radius from a target node.
 */
export function computeBlastRadius(
	graph: KnowledgeGraph,
	targetNode: GraphNode,
	maxDepth = 10,
): BlastRadiusResult {
	// Get all transitively affected nodes (things that depend on the target)
	const affected = getTransitiveDependencies(
		graph,
		targetNode.id,
		'incoming',
		[
			'calls',
			'imports',
			'depends_on',
			'called_by',
			'depended_by',
			'tested_by',
			'type_of',
		],
		maxDepth,
	)

	// Also get direct outgoing relationships for the target itself
	// (things the target depends on — relevant for type changes)
	const directDeps = getNeighbors(graph, targetNode.id, 'outgoing', [
		'calls',
		'imports',
		'queries',
		'mutates',
	])

	// Group affected nodes by file
	const fileMap = new Map<string, { nodes: GraphNode[]; minDistance: number }>()
	for (const [, entry] of affected) {
		const path = entry.node.filePath
		if (path === targetNode.filePath && entry.node.kind === 'file') continue

		const existing = fileMap.get(path)
		if (existing) {
			existing.nodes.push(entry.node)
			existing.minDistance = Math.min(existing.minDistance, entry.distance)
		} else {
			fileMap.set(path, { nodes: [entry.node], minDistance: entry.distance })
		}
	}

	// Build affected files list
	const affectedFiles: AffectedFile[] = []
	for (const [path, { nodes, minDistance }] of fileMap) {
		const reasons = nodes
			.slice(0, 3)
			.map((n) => `${n.kind} "${n.name}"`)
			.join(', ')
		affectedFiles.push({
			path,
			reason: `Contains ${reasons}${nodes.length > 3 ? ` and ${nodes.length - 3} more` : ''} that depend on "${targetNode.name}"`,
			distance: minDistance,
			nodes,
		})
	}
	affectedFiles.sort((a, b) => a.distance - b.distance)

	// Extract affected tests
	const affectedTests: AffectedTest[] = []
	for (const [, entry] of affected) {
		if (
			entry.node.kind === 'test_case' ||
			entry.node.kind === 'test_suite'
		) {
			affectedTests.push({
				path: entry.node.filePath,
				testName: entry.node.name,
				reason: `Tests code that depends on "${targetNode.name}"`,
				distance: entry.distance,
			})
		}
	}

	// Check for direct test relationships
	const directTests = getNeighbors(graph, targetNode.id, 'incoming', [
		'tests',
		'tested_by',
	])
	for (const testNode of directTests) {
		if (!affectedTests.some((t) => t.testName === testNode.name)) {
			affectedTests.push({
				path: testNode.filePath,
				testName: testNode.name,
				reason: `Directly tests "${targetNode.name}"`,
				distance: 1,
			})
		}
	}
	affectedTests.sort((a, b) => a.distance - b.distance)

	// Extract affected docs (nodes with 'documents' edges)
	const affectedDocs: AffectedDoc[] = []
	for (const [, entry] of affected) {
		const docEdges = getNeighbors(graph, entry.node.id, 'incoming', [
			'documents',
		])
		for (const docNode of docEdges) {
			if (!affectedDocs.some((d) => d.path === docNode.filePath)) {
				affectedDocs.push({
					path: docNode.filePath,
					reason: `Documents "${entry.node.name}" which depends on "${targetNode.name}"`,
				})
			}
		}
	}

	return {
		targetNode,
		affectedFiles,
		affectedTests,
		affectedDocs,
		totalAffectedNodes: affected.size,
	}
}

/**
 * Explain the path from target to an affected node — why it's affected.
 */
export function explainAffectedPath(
	graph: KnowledgeGraph,
	targetId: string,
	affectedId: string,
): string {
	const path = findShortestPath(graph, targetId, affectedId, 10)
	if (!path) return 'indirect dependency'

	const hops = path.edges.map((e) => e.kind).join(' → ')
	return `${path.distance} hops: ${hops}`
}
