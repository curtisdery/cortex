import { createHash } from 'crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'fs'
import { join, relative } from 'path'

// Supported file extensions for indexing
const INDEXABLE_EXTENSIONS = new Set([
	'.ts',
	'.tsx',
	'.js',
	'.jsx',
	'.mjs',
	'.cjs',
	'.py',
	'.sql',
	'.json',
	'.yaml',
	'.yml',
	'.env',
	'.toml',
])

// Directories always excluded from indexing
const EXCLUDED_DIRS = new Set([
	'node_modules',
	'.git',
	'dist',
	'build',
	'out',
	'.next',
	'.cache',
	'coverage',
	'__pycache__',
	'.venv',
	'venv',
	'.tox',
	'.mypy_cache',
	'.pytest_cache',
	'.turbo',
])

export type DiscoveredFile = {
	absolutePath: string
	relativePath: string
	contentHash: string
	extension: string
}

/**
 * Discover all indexable files in a project directory.
 *
 * Uses a manual walk instead of glob to:
 * - Avoid importing glob utilities that may pull in heavy dependencies
 * - Respect excluded directories early (prune entire subtrees)
 * - Compute content hashes during discovery (one pass)
 */
export function discoverFiles(
	projectRoot: string,
	options: {
		maxFiles?: number
		exclusions?: string[]
	} = {},
): DiscoveredFile[] {
	const maxFiles = options.maxFiles ?? 10_000
	const extraExclusions = new Set(options.exclusions ?? [])
	const files: DiscoveredFile[] = []

	function walk(dir: string): void {
		if (files.length >= maxFiles) return

		let entries: string[]
		try {
			const { readdirSync } = require('fs') as typeof import('fs')
			entries = readdirSync(dir)
		} catch {
			return
		}

		for (const entry of entries) {
			if (files.length >= maxFiles) return

			const fullPath = join(dir, entry)
			const relativePath = relative(projectRoot, fullPath)

			// Skip excluded directories
			if (EXCLUDED_DIRS.has(entry) || extraExclusions.has(entry)) continue
			// Skip hidden files/dirs (except .env)
			if (entry.startsWith('.') && !entry.startsWith('.env')) continue

			let stat
			try {
				stat = lstatSync(fullPath)
			} catch {
				continue
			}

			// Security: if symlink, verify target stays within project root
			if (stat.isSymbolicLink()) {
				try {
					const realTarget = realpathSync(fullPath)
					const realRoot = realpathSync(projectRoot)
					if (!realTarget.startsWith(realRoot)) continue // Escape attempt — skip
					stat = statSync(fullPath) // Re-stat the resolved target
				} catch {
					continue // Broken symlink — skip
				}
			}

			if (stat.isDirectory()) {
				walk(fullPath)
			} else if (stat.isFile()) {
				const ext = getExtension(entry)
				if (!INDEXABLE_EXTENSIONS.has(ext)) continue

				// Skip very large files (>500KB)
				if (stat.size > 500_000) continue

				try {
					const content = readFileSync(fullPath, 'utf-8')
					const contentHash = hashContent(content)

					files.push({
						absolutePath: fullPath,
						relativePath,
						contentHash,
						extension: ext,
					})
				} catch {
					// Skip unreadable files
				}
			}
		}
	}

	walk(projectRoot)
	return files
}

/**
 * Discover only files that have changed since last index.
 */
export function discoverChangedFiles(
	projectRoot: string,
	knownHashes: Record<string, string>,
	options: {
		maxFiles?: number
		exclusions?: string[]
	} = {},
): {
	changed: DiscoveredFile[]
	deleted: string[]
} {
	const allFiles = discoverFiles(projectRoot, options)
	const currentPaths = new Set(allFiles.map((f) => f.relativePath))

	const changed = allFiles.filter((file) => {
		const knownHash = knownHashes[file.relativePath]
		return !knownHash || knownHash !== file.contentHash
	})

	const deleted = Object.keys(knownHashes).filter(
		(path) => !currentPaths.has(path),
	)

	return { changed, deleted }
}

function getExtension(filename: string): string {
	// Handle .env files specially
	if (filename === '.env' || filename.startsWith('.env.')) return '.env'

	const lastDot = filename.lastIndexOf('.')
	if (lastDot === -1) return ''
	return filename.slice(lastDot)
}

function hashContent(content: string): string {
	return createHash('sha256').update(content).digest('hex').slice(0, 16)
}

/**
 * Read file content, returning null if the file doesn't exist or can't be read.
 */
export function readFileContent(absolutePath: string): string | null {
	if (!existsSync(absolutePath)) return null
	try {
		return readFileSync(absolutePath, 'utf-8')
	} catch {
		return null
	}
}
