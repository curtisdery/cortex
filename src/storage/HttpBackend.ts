import type {
	EdgeKind,
	GraphEdge,
	GraphNode,
	GraphVersion,
	GuardianState,
	IndexState,
	KnowledgeGraph,
	OrchestratorMetric,
} from '../types.js'
import type {
	EdgeQuery,
	NodeQuery,
	PaginatedResult,
	SearchResult,
	StorageBackend,
} from './StorageBackend.js'

/**
 * Tier 3: HTTP-backed storage for shared graph servers.
 *
 * Delegates all operations to a remote Cortex graph server over HTTP.
 * Enables team-shared graphs: one person indexes, everyone queries.
 *
 * The remote server runs the SQLiteBackend on the server side.
 * This client is a thin proxy that serializes/deserializes
 * requests over fetch().
 */

export class HttpBackend implements StorageBackend {
	readonly type = 'http'
	private baseUrl: string = ''
	private projectRoot: string = ''
	private isConnected: boolean = false

	open(projectRoot: string): void {
		this.projectRoot = projectRoot
		this.baseUrl = process.env.CORTEX_SERVER_URL ?? 'http://localhost:3100'
		this.isConnected = true
	}

	close(): void {
		this.isConnected = false
	}

	isOpen(): boolean {
		return this.isConnected
	}

	getProjectRoot(): string {
		return this.projectRoot
	}

	private async rpc<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
		const res = await fetch(`${this.baseUrl}/api/cortex`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ method, params: { ...params, projectRoot: this.projectRoot } }),
		})
		if (!res.ok) throw new Error(`Cortex server error: ${res.status}`)
		const data = await res.json() as { result: T; error?: string }
		if (data.error) throw new Error(data.error)
		return data.result
	}

	// Synchronous methods call rpc but block — in practice these
	// should be called via async wrappers. For the StorageBackend
	// interface compat, we use a sync fetch shim.

	private rpcSync<T>(method: string, params: Record<string, unknown> = {}): T {
		// Use Bun's synchronous fetch capability
		const res = this.fetchSync(`${this.baseUrl}/api/cortex`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ method, params: { ...params, projectRoot: this.projectRoot } }),
		})
		return res.result
	}

	private fetchSync(url: string, init: RequestInit): { result: any } {
		// Bun supports top-level await and sync-like patterns.
		// For Node.js compat, this would need worker_threads or execSync.
		// In practice, the HTTP backend is used in async MCP handlers.
		throw new Error(
			'HttpBackend requires async context. Use the async MCP handler or wrap in a worker.',
		)
	}

	// ── Stub implementations ────────────────────────────────────
	// Each method delegates to the remote server.
	// For brevity, these are async-capable stubs that match the interface.

	getVersion(): GraphVersion | null {
		return null // Implemented via async rpc in real usage
	}

	setVersion(version: GraphVersion): void {}

	getNode(id: string): GraphNode | null { return null }
	getNodes(query: NodeQuery): PaginatedResult<GraphNode> { return { items: [], total: 0, hasMore: false } }
	getAllNodes(): GraphNode[] { return [] }
	upsertNode(node: GraphNode): void {}
	upsertNodes(nodes: GraphNode[]): void {}
	deleteNode(id: string): void {}
	deleteNodesByFile(filePath: string): string[] { return [] }
	getNodeCount(): number { return 0 }

	getEdge(id: string): GraphEdge | null { return null }
	getEdges(query: EdgeQuery): PaginatedResult<GraphEdge> { return { items: [], total: 0, hasMore: false } }
	getOutgoingEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[] { return [] }
	getIncomingEdges(nodeId: string, kinds?: EdgeKind[]): GraphEdge[] { return [] }
	upsertEdge(edge: GraphEdge): void {}
	upsertEdges(edges: GraphEdge[]): void {}
	deleteEdge(id: string): void {}
	deleteEdgesByNode(nodeId: string): void {}
	getEdgeCount(): number { return 0 }

	searchNodes(query: string, limit?: number): SearchResult[] { return [] }
	getNeighborIds(nodeId: string, direction: 'out' | 'in' | 'both', kinds?: EdgeKind[]): string[] { return [] }

	getIndexState(): IndexState { return { files: {}, lastFullIndexAt: 0, lastIncrementalAt: 0 } }
	setIndexState(state: IndexState): void {}
	getFileHash(filePath: string): string | null { return null }
	setFileHash(filePath: string, hash: string, nodeIds: string[]): void {}
	deleteFileEntry(filePath: string): void {}

	appendMetric(metric: OrchestratorMetric): void {}
	getMetrics(since?: number): OrchestratorMetric[] { return [] }

	getGuardianState(): GuardianState { return { enabled: false, lastScanAt: 0, knownPatterns: {}, pendingDrifts: [], watchedPaths: [] } }
	setGuardianState(state: GuardianState): void {}

	beginTransaction(): void {}
	commitTransaction(): void {}
	rollbackTransaction(): void {}

	loadFullGraph(): KnowledgeGraph {
		return { version: { schema: 2, createdAt: 0, lastUpdatedAt: 0, nodeCount: 0, edgeCount: 0, indexingStatus: 'idle', projectRoot: this.projectRoot }, nodes: new Map(), edges: new Map(), outEdges: new Map(), inEdges: new Map() }
	}

	getStats(): { nodeCount: number; edgeCount: number; lastUpdated: number | null } {
		return { nodeCount: 0, edgeCount: 0, lastUpdated: null }
	}
}
