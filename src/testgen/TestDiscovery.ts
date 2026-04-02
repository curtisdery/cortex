import type { GraphNode, KnowledgeGraph } from '../types.js'
import { getNeighbors, findNodesByKind } from '../graph/traversal.js'

/**
 * Discovers untested code by querying the knowledge graph.
 *
 * A function/class is considered "untested" if no test_case or
 * test_suite node has a "tests" or "tested_by" edge pointing to it.
 */

export type UntestedEntity = {
	node: GraphNode
	callerCount: number
	hasExistingTests: boolean
	existingTestCount: number
}

/**
 * Find all functions and classes that lack test coverage.
 */
export function discoverUntestedCode(
	graph: KnowledgeGraph,
): UntestedEntity[] {
	const testableKinds = new Set<GraphNode['kind']>([
		'function',
		'method',
		'class',
		'component',
		'hook',
		'middleware',
	])

	const results: UntestedEntity[] = []

	for (const node of graph.nodes.values()) {
		if (!testableKinds.has(node.kind)) continue
		// Skip test files themselves
		if (isTestFile(node.filePath)) continue
		// Skip non-exported internals (less valuable to test directly)
		if (!node.exportedAs || node.exportedAs === 'none') continue

		const testEdges = getNeighbors(graph, node.id, 'incoming', [
			'tests',
			'tested_by',
		])

		const callers = getNeighbors(graph, node.id, 'incoming', [
			'calls',
			'imports',
		])

		results.push({
			node,
			callerCount: callers.length,
			hasExistingTests: testEdges.length > 0,
			existingTestCount: testEdges.length,
		})
	}

	return results
}

/**
 * Find untested code in a specific file.
 */
export function discoverUntestedInFile(
	graph: KnowledgeGraph,
	filePath: string,
): UntestedEntity[] {
	return discoverUntestedCode(graph).filter(
		(e) => e.node.filePath === filePath,
	)
}

/**
 * Get test coverage statistics for the project.
 */
export function getTestCoverageStats(graph: KnowledgeGraph): {
	totalTestable: number
	tested: number
	untested: number
	coveragePercent: number
	byKind: Record<string, { total: number; tested: number }>
} {
	const all = discoverUntestedCode(graph)
	const tested = all.filter((e) => e.hasExistingTests)

	const byKind: Record<string, { total: number; tested: number }> = {}
	for (const entity of all) {
		const kind = entity.node.kind
		if (!byKind[kind]) byKind[kind] = { total: 0, tested: 0 }
		byKind[kind]!.total++
		if (entity.hasExistingTests) byKind[kind]!.tested++
	}

	return {
		totalTestable: all.length,
		tested: tested.length,
		untested: all.length - tested.length,
		coveragePercent:
			all.length > 0
				? Math.round((tested.length / all.length) * 100)
				: 100,
		byKind,
	}
}

/**
 * Find existing test files in the project for style matching.
 */
export function findExistingTestFiles(
	graph: KnowledgeGraph,
): GraphNode[] {
	const fileNodes = findNodesByKind(graph, 'file')
	return fileNodes.filter((n) => isTestFile(n.filePath))
}

function isTestFile(filePath: string): boolean {
	return (
		filePath.includes('.test.') ||
		filePath.includes('.spec.') ||
		filePath.includes('__tests__') ||
		filePath.includes('test/') ||
		filePath.includes('tests/')
	)
}
