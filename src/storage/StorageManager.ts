import type { StorageBackend } from './StorageBackend.js'
import { SQLiteBackend } from './SQLiteBackend.js'

/**
 * Storage manager — singleton access to the active storage backend.
 *
 * Handles backend lifecycle, project switching, and provides
 * the factory for creating backends.
 *
 * Usage:
 *   const storage = getStorage(projectRoot)
 *   const node = storage.getNode('...')
 *   // storage stays open for the session
 */

const backends = new Map<string, StorageBackend>()

/**
 * Get or create a storage backend for a project.
 * Backends are cached by project root — calling this
 * multiple times with the same root returns the same instance.
 */
export function getStorage(projectRoot: string): StorageBackend {
	const existing = backends.get(projectRoot)
	if (existing?.isOpen()) return existing

	const backend = createBackend()
	backend.open(projectRoot)
	backends.set(projectRoot, backend)
	return backend
}

/**
 * Close all open backends. Call on process shutdown.
 */
export function closeAllStorage(): void {
	for (const [key, backend] of backends) {
		backend.close()
		backends.delete(key)
	}
}

/**
 * Close the backend for a specific project.
 */
export function closeStorage(projectRoot: string): void {
	const backend = backends.get(projectRoot)
	if (backend) {
		backend.close()
		backends.delete(projectRoot)
	}
}

/**
 * Check if a graph database exists for a project.
 */
export function storageExists(projectRoot: string): boolean {
	const { existsSync } = require('fs') as typeof import('fs')
	const { getCortexDbPath } = require('./SQLiteBackend.js') as typeof import('./SQLiteBackend.js')
	return existsSync(getCortexDbPath(projectRoot))
}

/**
 * Create a new backend instance.
 * Future: check config for backend type (sqlite, remote, etc.)
 */
function createBackend(): StorageBackend {
	return new SQLiteBackend()
}
