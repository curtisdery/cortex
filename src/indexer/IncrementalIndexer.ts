import { join } from 'path'
import type { KnowledgeGraph } from '../types.js'
import { loadGraph, loadIndexState, saveGraph, saveIndexState } from '../graph/GraphStore.js'
import { mergeIntoGraph } from '../graph/GraphBuilder.js'
import { removeNodeFromGraph } from '../graph/serialization.js'
import { readFileContent } from './FileDiscovery.js'
import { parseTypeScript } from './parsers/TypeScriptParser.js'
import { parseGeneric } from './parsers/GenericParser.js'
import { createHash } from 'crypto'
import { existsSync } from 'fs'

/**
 * Incremental indexer for real-time graph updates.
 *
 * Called by the Guardian FileWatcher when files change.
 * Processes only the changed files — re-parses and merges
 * into the existing graph.
 */

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

/**
 * Update the graph for a batch of changed file paths.
 * This is the primary entry point called by the Guardian daemon.
 */
export function updateFiles(
	projectRoot: string,
	changedPaths: string[],
): { updated: number; deleted: number; graph: KnowledgeGraph } {
	const graph = loadGraph(projectRoot)
	const indexState = loadIndexState(projectRoot)
	let updated = 0
	let deleted = 0

	for (const relativePath of changedPaths) {
		const absolutePath = join(projectRoot, relativePath)

		if (!existsSync(absolutePath)) {
			// File was deleted
			const fileState = indexState.files[relativePath]
			if (fileState) {
				for (const nodeId of fileState.nodeIds) {
					removeNodeFromGraph(graph, nodeId)
				}
				delete indexState.files[relativePath]
				deleted++
			}
			continue
		}

		// File exists — read and re-parse
		const content = readFileContent(absolutePath)
		if (!content) continue

		const contentHash = createHash('sha256')
			.update(content)
			.digest('hex')
			.slice(0, 16)

		// Skip if content hasn't actually changed
		const existing = indexState.files[relativePath]
		if (existing && existing.contentHash === contentHash) continue

		// Parse the file
		const ext = getExtension(relativePath)
		const result = TS_EXTENSIONS.has(ext)
			? parseTypeScript(content, relativePath)
			: parseGeneric(content, relativePath)

		// Update content hash on nodes
		for (const node of result.nodes) {
			node.contentHash = contentHash
		}

		// Get old node IDs for this file
		const oldNodeIds = existing?.nodeIds ?? []

		// Merge into graph (removes old, adds new)
		mergeIntoGraph(graph, relativePath, result, oldNodeIds)

		// Update index state
		indexState.files[relativePath] = {
			contentHash,
			lastIndexedAt: Date.now(),
			nodeIds: result.nodes.map((n) => n.id),
		}
		updated++
	}

	if (updated > 0 || deleted > 0) {
		indexState.lastIncrementalAt = Date.now()
		saveGraph(projectRoot, graph)
		saveIndexState(projectRoot, indexState)
	}

	return { updated, deleted, graph }
}

/**
 * Update a single file in the graph.
 * Convenience wrapper for updateFiles with one path.
 */
export function updateSingleFile(
	projectRoot: string,
	relativePath: string,
): { updated: boolean; graph: KnowledgeGraph } {
	const result = updateFiles(projectRoot, [relativePath])
	return {
		updated: result.updated > 0 || result.deleted > 0,
		graph: result.graph,
	}
}

function getExtension(filename: string): string {
	if (filename.endsWith('.env') || filename.includes('.env.')) return '.env'
	const lastDot = filename.lastIndexOf('.')
	if (lastDot === -1) return ''
	return filename.slice(lastDot)
}
