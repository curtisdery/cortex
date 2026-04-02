import type { GraphNode, GraphEdge, KnowledgeGraph, ParseResult } from '../types.js'
import type { StorageBackend } from './StorageBackend.js'
import type { DiscoveredFile } from '../indexer/FileDiscovery.js'
import { discoverFiles, discoverChangedFiles, readFileContent } from '../indexer/FileDiscovery.js'
import { parseTypeScript } from '../indexer/parsers/TypeScriptParser.js'
import { parsePython } from '../indexer/parsers/PythonParser.js'
import { parseConfig } from '../indexer/parsers/ConfigParser.js'
import { parseSQL } from '../indexer/parsers/SQLParser.js'
import { parseGeneric } from '../indexer/parsers/GenericParser.js'

/**
 * Indexes files directly into a StorageBackend (SQLite).
 *
 * Unlike the original IndexPipeline which builds an in-memory graph
 * then serializes to JSON, this adapter writes nodes/edges directly
 * to the database in batches. This means:
 * - No full graph in memory during indexing
 * - Transactional writes (crash-safe)
 * - Incremental updates are true row-level operations
 */

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const PYTHON_EXTENSIONS = new Set(['.py'])
const CONFIG_FILES = new Set(['.json', '.yaml', '.yml', '.toml', '.env'])
const SQL_EXTENSIONS = new Set(['.sql'])

export type IndexProgress = {
	phase: 'discovering' | 'parsing' | 'resolving' | 'done'
	totalFiles: number
	processedFiles: number
	currentFile?: string
	nodesCreated: number
	edgesCreated: number
}

export type ProgressCallback = (progress: IndexProgress) => void

/**
 * Full index: discover all files, parse, and write to storage.
 */
export function fullIndex(
	storage: StorageBackend,
	projectRoot: string,
	options: {
		maxFiles?: number
		exclusions?: string[]
		onProgress?: ProgressCallback
	} = {},
): IndexProgress {
	const progress: IndexProgress = {
		phase: 'discovering',
		totalFiles: 0,
		processedFiles: 0,
		nodesCreated: 0,
		edgesCreated: 0,
	}
	const onProgress = options.onProgress

	// Phase 1: Discover
	onProgress?.({ ...progress })
	const files = discoverFiles(projectRoot, {
		maxFiles: options.maxFiles,
		exclusions: options.exclusions,
	})
	progress.totalFiles = files.length
	progress.phase = 'parsing'
	onProgress?.({ ...progress })

	// Phase 2: Parse and write in a single transaction
	storage.beginTransaction()
	try {
		// Clear existing data for full reindex
		for (const node of storage.getAllNodes()) {
			storage.deleteNode(node.id)
		}

		const allEdges: GraphEdge[] = []

		for (let i = 0; i < files.length; i++) {
			const file = files[i]!
			progress.processedFiles = i + 1
			progress.currentFile = file.relativePath
			if (i % 50 === 0) onProgress?.({ ...progress })

			const content = readFileContent(file.absolutePath)
			if (!content) continue

			const result = parseFile(content, file.relativePath, file.extension)

			// Set content hashes
			for (const node of result.nodes) {
				node.contentHash = file.contentHash
			}

			// Write nodes
			storage.upsertNodes(result.nodes)
			progress.nodesCreated += result.nodes.length

			// Collect edges for resolution pass
			allEdges.push(...result.edges)

			// Track in file index
			storage.setFileHash(
				file.relativePath,
				file.contentHash,
				result.nodes.map((n) => n.id),
			)
		}

		// Phase 3: Resolve and write edges
		progress.phase = 'resolving'
		onProgress?.({ ...progress })

		for (const edge of allEdges) {
			// Only add edges whose both endpoints exist
			if (storage.getNode(edge.source) && storage.getNode(edge.target)) {
				storage.upsertEdge(edge)
				progress.edgesCreated++
			} else {
				// Try name-based resolution
				const resolved = tryResolveEdge(storage, edge)
				if (resolved) {
					storage.upsertEdge(resolved)
					progress.edgesCreated++
				}
			}
		}

		// Add contains edges (file → children)
		addContainsEdges(storage)

		// Update version
		storage.setVersion({
			schema: 2,
			createdAt: Date.now(),
			lastUpdatedAt: Date.now(),
			nodeCount: storage.getNodeCount(),
			edgeCount: storage.getEdgeCount(),
			indexingStatus: 'idle',
			projectRoot,
		})

		storage.commitTransaction()
	} catch (err) {
		storage.rollbackTransaction()
		throw err
	}

	progress.phase = 'done'
	progress.nodesCreated = storage.getNodeCount()
	progress.edgesCreated = storage.getEdgeCount()
	onProgress?.({ ...progress })

	return progress
}

/**
 * Incremental index: only process changed/new/deleted files.
 */
export function incrementalIndex(
	storage: StorageBackend,
	projectRoot: string,
	options: {
		maxFiles?: number
		exclusions?: string[]
		onProgress?: ProgressCallback
	} = {},
): { updated: number; deleted: number } {
	// Get known file hashes from storage
	const indexState = storage.getIndexState()
	const knownHashes: Record<string, string> = {}
	for (const [path, entry] of Object.entries(indexState.files)) {
		knownHashes[path] = entry.contentHash
	}

	const { changed, deleted } = discoverChangedFiles(projectRoot, knownHashes, {
		maxFiles: options.maxFiles,
		exclusions: options.exclusions,
	})

	if (changed.length === 0 && deleted.length === 0) {
		return { updated: 0, deleted: 0 }
	}

	storage.beginTransaction()
	try {
		// Handle deletions
		for (const path of deleted) {
			storage.deleteNodesByFile(path)
			storage.deleteFileEntry(path)
		}

		// Handle changes
		for (const file of changed) {
			const content = readFileContent(file.absolutePath)
			if (!content) continue

			// Remove old nodes for this file
			storage.deleteNodesByFile(file.relativePath)

			// Parse and insert new
			const result = parseFile(content, file.relativePath, file.extension)
			for (const node of result.nodes) {
				node.contentHash = file.contentHash
			}
			storage.upsertNodes(result.nodes)

			// Resolve and insert edges
			for (const edge of result.edges) {
				if (storage.getNode(edge.source) && storage.getNode(edge.target)) {
					storage.upsertEdge(edge)
				}
			}

			storage.setFileHash(
				file.relativePath,
				file.contentHash,
				result.nodes.map((n) => n.id),
			)
		}

		// Update version timestamp
		const version = storage.getVersion()
		if (version) {
			version.lastUpdatedAt = Date.now()
			version.nodeCount = storage.getNodeCount()
			version.edgeCount = storage.getEdgeCount()
			storage.setVersion(version)
		}

		storage.commitTransaction()
	} catch (err) {
		storage.rollbackTransaction()
		throw err
	}

	return { updated: changed.length, deleted: deleted.length }
}

/**
 * Index a batch of changed files (used by Guardian watcher).
 */
export function indexChangedFiles(
	storage: StorageBackend,
	projectRoot: string,
	changedPaths: string[],
): { updated: number; deleted: number } {
	const { join } = require('path') as typeof import('path')
	const { existsSync } = require('fs') as typeof import('fs')
	const { createHash } = require('crypto') as typeof import('crypto')

	let updated = 0
	let deleted = 0

	storage.beginTransaction()
	try {
		for (const relativePath of changedPaths) {
			const absolutePath = join(projectRoot, relativePath)

			if (!existsSync(absolutePath)) {
				storage.deleteNodesByFile(relativePath)
				storage.deleteFileEntry(relativePath)
				deleted++
				continue
			}

			const content = readFileContent(absolutePath)
			if (!content) continue

			const contentHash = createHash('sha256').update(content).digest('hex').slice(0, 16)
			const existingHash = storage.getFileHash(relativePath)
			if (existingHash === contentHash) continue

			storage.deleteNodesByFile(relativePath)
			const ext = getExtension(relativePath)
			const result = parseFile(content, relativePath, ext)
			for (const node of result.nodes) node.contentHash = contentHash
			storage.upsertNodes(result.nodes)

			for (const edge of result.edges) {
				if (storage.getNode(edge.source) && storage.getNode(edge.target)) {
					storage.upsertEdge(edge)
				}
			}

			storage.setFileHash(relativePath, contentHash, result.nodes.map((n) => n.id))
			updated++
		}

		storage.commitTransaction()
	} catch (err) {
		storage.rollbackTransaction()
		throw err
	}

	return { updated, deleted }
}

// ─── Internal ───────────────────────────────────────────────────

function parseFile(content: string, relativePath: string, extension: string): ParseResult {
	if (TS_EXTENSIONS.has(extension)) return parseTypeScript(content, relativePath)
	if (PYTHON_EXTENSIONS.has(extension)) return parsePython(content, relativePath)
	if (SQL_EXTENSIONS.has(extension)) return parseSQL(content, relativePath)
	if (CONFIG_FILES.has(extension) || isConfigFile(relativePath)) return parseConfig(content, relativePath)
	return parseGeneric(content, relativePath)
}

function isConfigFile(filePath: string): boolean {
	const name = filePath.split('/').pop() ?? ''
	return name === 'package.json' || name === 'tsconfig.json' || name.startsWith('.env') || name === 'pyproject.toml'
}

function getExtension(filename: string): string {
	if (filename.endsWith('.env') || filename.includes('.env.')) return '.env'
	const lastDot = filename.lastIndexOf('.')
	if (lastDot === -1) return ''
	return filename.slice(lastDot)
}

function tryResolveEdge(storage: StorageBackend, edge: GraphEdge): GraphEdge | null {
	if (!storage.getNode(edge.source)) return null
	const parts = edge.target.split(':')
	const targetName = parts[parts.length - 1]
	if (!targetName) return null

	const results = storage.getNodes({ nameExact: targetName, limit: 1 })
	if (results.items.length > 0 && results.items[0]!.id !== edge.source) {
		return {
			...edge,
			id: `${edge.source}-${edge.kind}-${results.items[0]!.id}`,
			target: results.items[0]!.id,
		}
	}
	return null
}

function addContainsEdges(storage: StorageBackend): void {
	const fileNodes = storage.getNodes({ kind: 'file' })

	for (const fileNode of fileNodes.items) {
		const children = storage.getNodes({ filePath: fileNode.filePath })
		for (const child of children.items) {
			if (child.kind === 'file') continue
			const edgeId = `${fileNode.id}-contains-${child.id}`
			if (!storage.getEdge(edgeId)) {
				storage.upsertEdge({
					id: edgeId,
					source: fileNode.id,
					target: child.id,
					kind: 'contains',
					metadata: {},
					lastIndexedAt: Date.now(),
				})
			}
		}
	}
}
