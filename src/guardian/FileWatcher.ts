import { watch, type FSWatcher } from 'fs'
import { relative } from 'path'

/**
 * File system watcher with debouncing for incremental graph updates.
 *
 * Uses fs.watch with recursive: true on the project root.
 * Debounces changes with a configurable idle timeout to batch updates.
 * Filters out node_modules, .git, build outputs, etc.
 */

const EXCLUDED_PATTERNS = [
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
	'.turbo',
]

const INDEXABLE_EXTENSIONS = new Set([
	'.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
	'.py', '.sql', '.json', '.yaml', '.yml', '.toml',
])

export type FileChangeHandler = (changedPaths: string[]) => void

export type FileWatcherOptions = {
	debounceMs?: number
	exclusions?: string[]
	onError?: (error: Error) => void
}

export type FileWatcherInstance = {
	start(): void
	stop(): void
	isRunning(): boolean
	getChangeCount(): number
}

/**
 * Create a file watcher for a project directory.
 * Returns a controllable watcher instance.
 */
export function createFileWatcher(
	projectRoot: string,
	onChange: FileChangeHandler,
	options: FileWatcherOptions = {},
): FileWatcherInstance {
	const debounceMs = options.debounceMs ?? 500
	const extraExclusions = new Set(options.exclusions ?? [])

	let watcher: FSWatcher | null = null
	let pendingPaths = new Set<string>()
	let debounceTimer: ReturnType<typeof setTimeout> | null = null
	let changeCount = 0

	function shouldIgnore(filePath: string): boolean {
		const parts = filePath.split('/')
		for (const part of parts) {
			if (EXCLUDED_PATTERNS.includes(part) || extraExclusions.has(part)) {
				return true
			}
			// Skip hidden files/dirs except .env
			if (part.startsWith('.') && !part.startsWith('.env')) {
				return true
			}
		}

		// Check extension
		const lastDot = filePath.lastIndexOf('.')
		if (lastDot === -1) return true
		const ext = filePath.slice(lastDot)
		return !INDEXABLE_EXTENSIONS.has(ext)
	}

	function handleChange(_event: string, filename: string | null): void {
		if (!filename) return

		const relativePath = filename.startsWith(projectRoot)
			? relative(projectRoot, filename)
			: filename

		if (shouldIgnore(relativePath)) return

		pendingPaths.add(relativePath)
		changeCount++

		// Reset debounce timer
		if (debounceTimer) clearTimeout(debounceTimer)
		debounceTimer = setTimeout(() => {
			const paths = Array.from(pendingPaths)
			pendingPaths = new Set()
			if (paths.length > 0) {
				onChange(paths)
			}
		}, debounceMs)
	}

	return {
		start() {
			if (watcher) return

			try {
				watcher = watch(
					projectRoot,
					{ recursive: true },
					handleChange,
				)

				watcher.on('error', (err) => {
					options.onError?.(err)
				})
			} catch (err) {
				options.onError?.(err as Error)
			}
		},

		stop() {
			if (debounceTimer) {
				clearTimeout(debounceTimer)
				debounceTimer = null
			}
			if (watcher) {
				watcher.close()
				watcher = null
			}
			pendingPaths.clear()
		},

		isRunning() {
			return watcher !== null
		},

		getChangeCount() {
			return changeCount
		},
	}
}
