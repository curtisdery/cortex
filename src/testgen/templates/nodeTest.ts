/**
 * Node.js built-in test runner template (node:test).
 */

export function nodeTestTemplate(
	targetName: string,
	importPath: string,
	testCases: string[],
): string {
	const cases = testCases.map((tc) => `\t${tc}`).join('\n\n')

	return `import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ${targetName} } from '${importPath}'

describe('${targetName}', () => {
${cases}
})
`
}

export function nodeTestCase(
	description: string,
	body: string,
): string {
	return `it('${description}', () => {
\t\t${body}
\t})`
}

export function nodeTestAsyncCase(
	description: string,
	body: string,
): string {
	return `it('${description}', async () => {
\t\t${body}
\t})`
}
