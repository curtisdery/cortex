import type { GuardianState } from '../types.js'
import { graphExists, getCortexDir } from '../graph/GraphStore.js'
import { createFileWatcher, type FileWatcherInstance } from './FileWatcher.js'
import { updateFiles } from '../indexer/IncrementalIndexer.js'
import { detectDrift } from './DriftDetector.js'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

/**
 * Guardian daemon — background file watcher with incremental
 * graph updates and periodic drift detection.
 *
 * Follows the closure-based service pattern from extractMemories.
 * Initialized via startBackgroundHousekeeping() when CORTEX is enabled.
 */

let watcher: FileWatcherInstance | null = null
let projectRoot: string | null = null
let changesSinceDriftScan = 0
const DRIFT_SCAN_THRESHOLD = 50 // Run drift detection every N file changes

/**
 * Initialize the Guardian daemon for a project.
 * Called from backgroundHousekeeping when feature('CORTEX') is active.
 */
export function initGuardianDaemon(root: string): void {
	if (watcher?.isRunning()) return
	if (!graphExists(root)) return

	projectRoot = root
	const state = loadGuardianState(root)

	if (!state.enabled) return

	startWatching(root)
}

/**
 * Start file watching.
 */
export function startWatching(root: string): void {
	if (watcher?.isRunning()) return

	projectRoot = root

	watcher = createFileWatcher(
		root,
		(changedPaths) => {
			handleFileChanges(root, changedPaths)
		},
		{
			debounceMs: 500,
			onError: (err) => {
				// Silently handle watcher errors — non-critical
			},
		},
	)

	watcher.start()
	saveGuardianState(root, { ...loadGuardianState(root), enabled: true })
}

/**
 * Stop file watching.
 */
export function stopWatching(): void {
	if (watcher) {
		watcher.stop()
		watcher = null
	}
	if (projectRoot) {
		saveGuardianState(projectRoot, {
			...loadGuardianState(projectRoot),
			enabled: false,
		})
	}
}

/**
 * Check if the guardian is currently running.
 */
export function isGuardianRunning(): boolean {
	return watcher?.isRunning() ?? false
}

/**
 * Get the current guardian status.
 */
export function getGuardianStatus(root: string): {
	running: boolean
	changeCount: number
	state: GuardianState
} {
	return {
		running: watcher?.isRunning() ?? false,
		changeCount: watcher?.getChangeCount() ?? 0,
		state: loadGuardianState(root),
	}
}

/**
 * Run a one-shot scan: incremental index + drift detection.
 */
export function runGuardianScan(root: string): {
	driftCount: number
	formatted: string
} {
	const graph = require('../graph/GraphStore.js').loadGraph(root) as ReturnType<
		typeof import('../graph/GraphStore.js').loadGraph
	>

	const drifts = detectDrift(graph)
	const { formatDriftReports } = require('./DriftDetector.js') as typeof import('./DriftDetector.js')

	const state = loadGuardianState(root)
	state.lastScanAt = Date.now()
	state.pendingDrifts = drifts
	saveGuardianState(root, state)

	return {
		driftCount: drifts.length,
		formatted: formatDriftReports(drifts),
	}
}

// ─── Internal ───────────────────────────────────────────────────

function handleFileChanges(root: string, changedPaths: string[]): void {
	// Incremental graph update
	updateFiles(root, changedPaths)

	// Periodic drift detection
	changesSinceDriftScan += changedPaths.length
	if (changesSinceDriftScan >= DRIFT_SCAN_THRESHOLD) {
		changesSinceDriftScan = 0
		// Run drift detection asynchronously (don't block the watcher)
		setTimeout(() => {
			runGuardianScan(root)
		}, 100)
	}
}

// ─── State Persistence ──────────────────────────────────────────

function loadGuardianState(root: string): GuardianState {
	const dir = getCortexDir(root)
	const statePath = join(dir, 'guardian-state.json')

	if (!existsSync(statePath)) {
		return {
			enabled: false,
			lastScanAt: 0,
			knownPatterns: {},
			pendingDrifts: [],
			watchedPaths: [],
		}
	}

	try {
		return JSON.parse(readFileSync(statePath, 'utf-8'))
	} catch {
		return {
			enabled: false,
			lastScanAt: 0,
			knownPatterns: {},
			pendingDrifts: [],
			watchedPaths: [],
		}
	}
}

function saveGuardianState(root: string, state: GuardianState): void {
	const dir = getCortexDir(root)
	const statePath = join(dir, 'guardian-state.json')

	try {
		writeFileSync(statePath, JSON.stringify(state), 'utf-8')
	} catch {
		// Non-critical — guardian state is best-effort
	}
}
