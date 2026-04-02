/**
 * Jest test template for generated tests.
 */

export function jestTemplate(
	targetName: string,
	importPath: string,
	testCases: string[],
): string {
	const cases = testCases.map((tc) => `\t${tc}`).join('\n\n')

	return `import { ${targetName} } from '${importPath}'

describe('${targetName}', () => {
${cases}
})
`
}

export function jestTestCase(description: string, body: string): string {
	return `it('${description}', () => {
\t\t${body}
\t})`
}

export function jestAsyncTestCase(
	description: string,
	body: string,
): string {
	return `it('${description}', async () => {
\t\t${body}
\t})`
}
