import type { GraphNode, GraphEdge, KnowledgeGraph } from '../types.js'
import type { StorageBackend, PaginatedResult, NodeQuery, SearchResult } from './StorageBackend.js'
import { getStorage, storageExists } from './StorageManager.js'

/**
 * Tier 3: Federated multi-repo graph support.
 *
 * Enables querying across multiple Cortex graphs simultaneously.
 * Each repo maintains its own graph. The federation layer:
 * - Merges query results from multiple backends
 * - Deduplicates shared dependencies (e.g., npm packages)
 * - Links repos via published API contracts
 *
 * Usage:
 *   const fed = new FederatedGraph(['/repo/a', '/repo/b', '/repo/c'])
 *   fed.searchAcrossRepos('processPayment')
 */

export class FederatedGraph {
	private repos: Map<string, StorageBackend> = new Map()

	constructor(projectRoots: string[]) {
		for (const root of projectRoots) {
			if (storageExists(root)) {
				this.repos.set(root, getStorage(root))
			}
		}
	}

	/**
	 * Get the number of connected repos.
	 */
	get repoCount(): number {
		return this.repos.size
	}

	/**
	 * Get stats across all repos.
	 */
	getAggregateStats(): {
		repos: number
		totalNodes: number
		totalEdges: number
		byRepo: Array<{ root: string; nodes: number; edges: number }>
	} {
		const byRepo: Array<{ root: string; nodes: number; edges: number }> = []
		let totalNodes = 0
		let totalEdges = 0

		for (const [root, backend] of this.repos) {
			const stats = backend.getStats()
			byRepo.push({ root, nodes: stats.nodeCount, edges: stats.edgeCount })
			totalNodes += stats.nodeCount
			totalEdges += stats.edgeCount
		}

		return { repos: this.repos.size, totalNodes, totalEdges, byRepo }
	}

	/**
	 * Search for nodes across all repos.
	 */
	searchAcrossRepos(query: string, limit = 20): Array<{
		repo: string
		results: SearchResult[]
	}> {
		const allResults: Array<{ repo: string; results: SearchResult[] }> = []

		for (const [root, backend] of this.repos) {
			const results = backend.searchNodes(query, limit)
			if (results.length > 0) {
				allResults.push({ repo: root, results })
			}
		}

		return allResults
	}

	/**
	 * Find a node by name across all repos.
	 */
	findNodeAcrossRepos(name: string): Array<{
		repo: string
		nodes: GraphNode[]
	}> {
		const results: Array<{ repo: string; nodes: GraphNode[] }> = []

		for (const [root, backend] of this.repos) {
			const found = backend.getNodes({ name, limit: 10 })
			if (found.items.length > 0) {
				results.push({ repo: root, nodes: found.items })
			}
		}

		return results
	}

	/**
	 * Find cross-repo dependencies.
	 * Looks for shared npm package names that appear in multiple repos.
	 */
	findSharedDependencies(): Array<{
		packageName: string
		repos: string[]
	}> {
		const packageRepos = new Map<string, string[]>()

		for (const [root, backend] of this.repos) {
			const configKeys = backend.getNodes({ kind: 'config_key', limit: 1000 })
			for (const node of configKeys.items) {
				if (node.name.startsWith('dep:')) {
					const pkg = node.name.slice(4)
					if (!packageRepos.has(pkg)) packageRepos.set(pkg, [])
					packageRepos.get(pkg)!.push(root)
				}
			}
		}

		return Array.from(packageRepos.entries())
			.filter(([, repos]) => repos.length > 1)
			.map(([packageName, repos]) => ({ packageName, repos }))
			.sort((a, b) => b.repos.length - a.repos.length)
	}

	/**
	 * Format federated stats for display.
	 */
	formatStats(): string {
		const stats = this.getAggregateStats()
		const lines = [
			`Federated Graph: ${stats.repos} repos`,
			`  Total nodes: ${stats.totalNodes}`,
			`  Total edges: ${stats.totalEdges}`,
			'',
			'  By repo:',
		]

		for (const r of stats.byRepo) {
			const name = r.root.split('/').pop() ?? r.root
			lines.push(`    ${name.padEnd(25)} ${r.nodes} nodes, ${r.edges} edges`)
		}

		return lines.join('\n')
	}

	/**
	 * Close all backends.
	 */
	close(): void {
		for (const [, backend] of this.repos) {
			backend.close()
		}
		this.repos.clear()
	}
}
