import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { GeneratedTest } from '../types.js'
import type { TestFramework } from './TestGenerator.js'

/**
 * Writes generated tests to disk and executes them.
 *
 * For `generate_and_run` mode:
 * 1. Write test file to disk
 * 2. Execute the test runner
 * 3. If tests fail, capture error output for regeneration
 */

export type TestRunResult = {
	test: GeneratedTest
	passed: boolean
	output: string
	errorOutput?: string
}

/**
 * Write a generated test file to disk.
 */
export function writeTestFile(
	projectRoot: string,
	test: GeneratedTest,
): string {
	const absolutePath = join(projectRoot, test.filePath)
	const dir = dirname(absolutePath)

	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true })
	}

	writeFileSync(absolutePath, test.content, 'utf-8')
	return absolutePath
}

/**
 * Write multiple test files to disk.
 */
export function writeTestFiles(
	projectRoot: string,
	tests: GeneratedTest[],
): string[] {
	return tests.map((t) => writeTestFile(projectRoot, t))
}

/**
 * Build command and args array for running a test file.
 * Uses array form to prevent command injection via file paths.
 */
export function buildRunCommand(
	framework: TestFramework,
	testFilePath: string,
): { cmd: string; args: string[] } {
	switch (framework) {
		case 'jest':
			return { cmd: 'npx', args: ['jest', '--no-coverage', testFilePath] }
		case 'vitest':
			return { cmd: 'npx', args: ['vitest', 'run', testFilePath] }
		case 'pytest':
			return { cmd: 'python', args: ['-m', 'pytest', testFilePath, '-v'] }
		case 'node:test':
			return { cmd: 'node', args: ['--test', testFilePath] }
	}
}

/**
 * Run a single test file and capture the output.
 * Uses execFileSync with array args to prevent command injection.
 */
export function runTestFile(
	projectRoot: string,
	test: GeneratedTest,
): TestRunResult {
	const absolutePath = join(projectRoot, test.filePath)
	const { cmd, args } = buildRunCommand(test.framework, absolutePath)

	try {
		const { execFileSync } = require('child_process') as typeof import('child_process')
		const output = execFileSync(cmd, args, {
			cwd: projectRoot,
			encoding: 'utf-8',
			timeout: 30_000,
			stdio: ['pipe', 'pipe', 'pipe'],
		})

		return {
			test: { ...test, status: 'passing', iterations: test.iterations + 1 },
			passed: true,
			output: output.slice(0, 5000),
		}
	} catch (error: unknown) {
		const execError = error as {
			stdout?: string
			stderr?: string
			message?: string
		}
		const errorOutput = [
			execError.stdout?.slice(0, 3000) ?? '',
			execError.stderr?.slice(0, 3000) ?? '',
		]
			.filter(Boolean)
			.join('\n')

		return {
			test: { ...test, status: 'failing', iterations: test.iterations + 1, lastError: errorOutput.slice(0, 2000) },
			passed: false,
			output: errorOutput.slice(0, 5000),
			errorOutput: errorOutput.slice(0, 2000),
		}
	}
}

/**
 * Run all generated tests and return results.
 */
export function runAllTests(
	projectRoot: string,
	tests: GeneratedTest[],
): TestRunResult[] {
	return tests.map((test) => {
		// Write to disk first
		writeTestFile(projectRoot, test)
		// Then run
		return runTestFile(projectRoot, test)
	})
}

/**
 * Format test run results for display.
 */
export function formatTestResults(results: TestRunResult[]): string {
	const passed = results.filter((r) => r.passed)
	const failed = results.filter((r) => !r.passed)

	const lines = [
		`Test Results: ${passed.length}/${results.length} passed`,
		'',
	]

	if (passed.length > 0) {
		lines.push('Passing:')
		for (const r of passed) {
			lines.push(`  OK  ${r.test.filePath}`)
		}
	}

	if (failed.length > 0) {
		lines.push('')
		lines.push('Failing:')
		for (const r of failed) {
			lines.push(`  FAIL  ${r.test.filePath}`)
			if (r.errorOutput) {
				const firstLine = r.errorOutput.split('\n')[0] ?? ''
				lines.push(`        ${firstLine.slice(0, 100)}`)
			}
		}
	}

	return lines.join('\n')
}
