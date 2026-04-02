import type { CortexAppState, IndexState, KnowledgeGraph, ParseResult } from '../types.js'
import { buildGraph, mergeIntoGraph } from '../graph/GraphBuilder.js'
import {
	loadGraph,
	loadIndexState,
	saveGraph,
	saveIndexState,
} from '../graph/GraphStore.js'
import { removeNodeFromGraph } from '../graph/serialization.js'
import {
	discoverChangedFiles,
	discoverFiles,
	readFileContent,
	type DiscoveredFile,
} from './FileDiscovery.js'
import { parseGeneric } from './parsers/GenericParser.js'
import { parseTypeScript } from './parsers/TypeScriptParser.js'
import { parsePython } from './parsers/PythonParser.js'
import { parseConfig } from './parsers/ConfigParser.js'
import { parseSQL } from './parsers/SQLParser.js'

export type IndexProgressCallback = (progress: CortexAppState['indexProgress']) => void

// Extensions handled by the TypeScript parser
const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])
const PYTHON_EXTENSIONS = new Set(['.py'])
const CONFIG_FILES = new Set(['.json', '.yaml', '.yml', '.toml', '.env'])
const SQL_EXTENSIONS = new Set(['.sql'])

/**
 * Run a full index of the project.
 * Discovers all files, parses them, and builds the graph from scratch.
 */
export function runFullIndex(
	projectRoot: string,
	options: {
		maxFiles?: number
		exclusions?: string[]
		onProgress?: IndexProgressCallback
	} = {},
): { graph: KnowledgeGraph; indexState: IndexState } {
	const onProgress = options.onProgress

	// Phase 1: Discover files
	onProgress?.({ totalFiles: 0, indexedFiles: 0, currentFile: 'Discovering files...' })
	const files = discoverFiles(projectRoot, {
		maxFiles: options.maxFiles,
		exclusions: options.exclusions,
	})

	const totalFiles = files.length
	onProgress?.({ totalFiles, indexedFiles: 0, currentFile: 'Parsing files...' })

	// Phase 2: Parse all files
	const parseResults = new Map<string, ParseResult>()
	const indexState: IndexState = {
		files: {},
		lastFullIndexAt: Date.now(),
		lastIncrementalAt: Date.now(),
	}

	for (let i = 0; i < files.length; i++) {
		const file = files[i]!
		onProgress?.({
			totalFiles,
			indexedFiles: i,
			currentFile: file.relativePath,
		})

		const content = readFileContent(file.absolutePath)
		if (!content) continue

		const result = parseFile(content, file.relativePath, file.extension)
		parseResults.set(file.relativePath, result)

		// Update content hash on all nodes
		for (const node of result.nodes) {
			node.contentHash = file.contentHash
		}

		// Track in index state
		indexState.files[file.relativePath] = {
			contentHash: file.contentHash,
			lastIndexedAt: Date.now(),
			nodeIds: result.nodes.map((n) => n.id),
		}
	}

	// Phase 3: Build graph
	onProgress?.({ totalFiles, indexedFiles: totalFiles, currentFile: 'Building graph...' })
	const graph = buildGraph(projectRoot, parseResults)

	// Phase 4: Persist
	saveGraph(projectRoot, graph)
	saveIndexState(projectRoot, indexState)

	onProgress?.({ totalFiles, indexedFiles: totalFiles })

	return { graph, indexState }
}

/**
 * Run an incremental index — only process changed/new/deleted files.
 */
export function runIncrementalIndex(
	projectRoot: string,
	options: {
		maxFiles?: number
		exclusions?: string[]
		onProgress?: IndexProgressCallback
	} = {},
): { graph: KnowledgeGraph; indexState: IndexState; changedCount: number } {
	const onProgress = options.onProgress
	const existingIndexState = loadIndexState(projectRoot)

	// Find what changed
	const knownHashes: Record<string, string> = {}
	for (const [path, state] of Object.entries(existingIndexState.files)) {
		knownHashes[path] = state.contentHash
	}

	const { changed, deleted } = discoverChangedFiles(
		projectRoot,
		knownHashes,
		{ maxFiles: options.maxFiles, exclusions: options.exclusions },
	)

	if (changed.length === 0 && deleted.length === 0) {
		const graph = loadGraph(projectRoot)
		return { graph, indexState: existingIndexState, changedCount: 0 }
	}

	// Load existing graph
	const graph = loadGraph(projectRoot)

	// Handle deletions
	for (const deletedPath of deleted) {
		const fileState = existingIndexState.files[deletedPath]
		if (fileState) {
			for (const nodeId of fileState.nodeIds) {
				removeNodeFromGraph(graph, nodeId)
			}
			delete existingIndexState.files[deletedPath]
		}
	}

	// Handle changes/additions
	for (let i = 0; i < changed.length; i++) {
		const file = changed[i]!
		onProgress?.({
			totalFiles: changed.length,
			indexedFiles: i,
			currentFile: file.relativePath,
		})

		const content = readFileContent(file.absolutePath)
		if (!content) continue

		const result = parseFile(content, file.relativePath, file.extension)

		// Update content hash on nodes
		for (const node of result.nodes) {
			node.contentHash = file.contentHash
		}

		// Get old node IDs for this file
		const oldNodeIds = existingIndexState.files[file.relativePath]?.nodeIds ?? []

		// Merge into graph
		mergeIntoGraph(graph, file.relativePath, result, oldNodeIds)

		// Update index state
		existingIndexState.files[file.relativePath] = {
			contentHash: file.contentHash,
			lastIndexedAt: Date.now(),
			nodeIds: result.nodes.map((n) => n.id),
		}
	}

	existingIndexState.lastIncrementalAt = Date.now()

	// Persist
	saveGraph(projectRoot, graph)
	saveIndexState(projectRoot, existingIndexState)

	onProgress?.({
		totalFiles: changed.length,
		indexedFiles: changed.length,
	})

	return {
		graph,
		indexState: existingIndexState,
		changedCount: changed.length + deleted.length,
	}
}

/**
 * Index a single file and update the graph.
 * Used by the Guardian file watcher for real-time updates.
 */
export function indexSingleFile(
	projectRoot: string,
	relativePath: string,
	absolutePath: string,
): { nodeCount: number } {
	const content = readFileContent(absolutePath)
	if (!content) return { nodeCount: 0 }

	const ext = getExtension(relativePath)
	const result = parseFile(content, relativePath, ext)
	const contentHash = require('crypto')
		.createHash('sha256')
		.update(content)
		.digest('hex')
		.slice(0, 16)

	for (const node of result.nodes) {
		node.contentHash = contentHash
	}

	const graph = loadGraph(projectRoot)
	const indexState = loadIndexState(projectRoot)

	const oldNodeIds = indexState.files[relativePath]?.nodeIds ?? []
	mergeIntoGraph(graph, relativePath, result, oldNodeIds)

	indexState.files[relativePath] = {
		contentHash,
		lastIndexedAt: Date.now(),
		nodeIds: result.nodes.map((n) => n.id),
	}
	indexState.lastIncrementalAt = Date.now()

	saveGraph(projectRoot, graph)
	saveIndexState(projectRoot, indexState)

	return { nodeCount: result.nodes.length }
}

// ─── Internal Helpers ───────────────────────────────────────────

function parseFile(
	content: string,
	relativePath: string,
	extension: string,
): ParseResult {
	if (TS_EXTENSIONS.has(extension)) {
		return parseTypeScript(content, relativePath)
	}
	if (PYTHON_EXTENSIONS.has(extension)) {
		return parsePython(content, relativePath)
	}
	if (SQL_EXTENSIONS.has(extension)) {
		return parseSQL(content, relativePath)
	}
	if (CONFIG_FILES.has(extension) || isConfigFile(relativePath)) {
		return parseConfig(content, relativePath)
	}
	return parseGeneric(content, relativePath)
}

function isConfigFile(filePath: string): boolean {
	const name = filePath.split('/').pop() ?? ''
	return (
		name === 'package.json' ||
		name === 'tsconfig.json' ||
		name.startsWith('.env') ||
		name === 'pyproject.toml'
	)
}

function getExtension(filename: string): string {
	if (filename.endsWith('.env') || filename.includes('.env.')) return '.env'
	const lastDot = filename.lastIndexOf('.')
	if (lastDot === -1) return ''
	return filename.slice(lastDot)
}
