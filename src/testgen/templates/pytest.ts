/**
 * Pytest test template for generated tests.
 */

export function pytestTemplate(
	targetName: string,
	importPath: string,
	testCases: string[],
): string {
	const modulePath = importPath.replace(/\//g, '.').replace(/\.py$/, '')
	const cases = testCases.join('\n\n')

	return `from ${modulePath} import ${targetName}

${cases}
`
}

export function pytestTestCase(
	functionName: string,
	body: string,
): string {
	return `def test_${functionName}():
\t${body}`
}

export function pytestAsyncTestCase(
	functionName: string,
	body: string,
): string {
	return `import pytest

@pytest.mark.asyncio
async def test_${functionName}():
\t${body}`
}
