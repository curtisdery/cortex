/**
 * Vitest test template for generated tests.
 */

export function vitestTemplate(
	targetName: string,
	importPath: string,
	testCases: string[],
): string {
	const cases = testCases.map((tc) => `\t${tc}`).join('\n\n')

	return `import { describe, it, expect } from 'vitest'
import { ${targetName} } from '${importPath}'

describe('${targetName}', () => {
${cases}
})
`
}

export function vitestTestCase(
	description: string,
	body: string,
): string {
	return `it('${description}', () => {
\t\t${body}
\t})`
}

export function vitestAsyncTestCase(
	description: string,
	body: string,
): string {
	return `it('${description}', async () => {
\t\t${body}
\t})`
}
